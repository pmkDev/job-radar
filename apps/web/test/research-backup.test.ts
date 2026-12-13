import { assessEmployer, fakeAiProvider, memoryDocumentStore, recordOf, researchStoreOn, type Citation, type EmployerAssessment, type ResearchStore, type WebSearchResult } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { applicationStoreDeclaration } from "../src/indexeddb-applications.js";
import { explanationStoreDeclaration } from "../src/indexeddb-explanations.js";
import { openPositionStoreDeclaration } from "../src/indexeddb-open-positions.js";
import { indexedDbResearchStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { rerankCacheDeclaration } from "../src/indexeddb-rerank-cache.js";
import { researchStoreDeclaration } from "../src/indexeddb-research.js";
import { telemetryStoreDeclaration } from "../src/indexeddb-telemetry.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);
const KEY = "name:fernwoodanalytics";
const OTHER = "name:globexexample";
/** A key-shaped value that the app is given and must never write into a backup. */
const PLACEHOLDER_KEY = "placeholder-ai-key";

/** Invented company and sources only. */
const source = (slug: string, quote: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote });
const answer = (label: string, citations: Citation[]): WebSearchResult => ({ text: `Finding: ${label}\nA report says so.`, citations, usage: { inputTokens: 900, outputTokens: 90 } });
async function researched(company = "Fernwood Analytics GmbH"): Promise<EmployerAssessment> {
  const { provider } = fakeAiProvider({
    searches: [answer("50-250", [source("headcount", `${company} employs about 180 people.`)]), answer("strained", [source("funding", "The company is looking for new investors.")]), answer("unknown", []), answer("unknown", []), answer("unknown", []), answer("unknown", []), answer("unknown", []), answer("unknown", [])],
  });
  return assessEmployer(provider, { model: "claude-sonnet-5-5", company, history: [], now: () => NOW });
}

const stores = (researchStore: ResearchStore) => webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), researchStore });
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "employer-research": section } });

describe("the research store in IndexedDB", () => {
  it("holds nothing in a new browser", async () => {
    const store = indexedDbResearchStore(new IDBFactory());
    await expect(store.get(KEY)).resolves.toBeUndefined();
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: 1, research: [] });
  });

  it("keeps a result by the company, also for a store opened later", async () => {
    const factory = new IDBFactory();
    const assessment = await researched();
    await indexedDbResearchStore(factory).put({ companyKey: KEY, record: recordOf(assessment) });

    const later = indexedDbResearchStore(factory);
    await expect(later.get(KEY)).resolves.toEqual(recordOf(assessment));
    await expect(later.get(OTHER)).resolves.toBeUndefined();
  });

  it("is added as database version 9 to a database that held the earlier stores, and keeps them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration, openPositionStoreDeclaration, applicationStoreDeclaration, telemetryStoreDeclaration, explanationStoreDeclaration], factory);
    await documentStoreIn(old, "labels").put("kept", { note: "from version 8" });
    expect(researchStoreDeclaration.since).toBe(9);

    await indexedDbResearchStore(factory).put({ companyKey: KEY, record: recordOf(await researched()) });

    await expect(documentStoreIn(userDataDatabase(factory), "labels").get("kept")).resolves.toEqual({ note: "from version 8" });
    await expect(indexedDbResearchStore(factory).get(KEY)).resolves.toMatchObject({ company: "Fernwood Analytics GmbH" });
  });
});

describe("the employer research in the backup", () => {
  it("survives an export and import round trip into an empty store, with its sources and dates", async () => {
    const source = indexedDbResearchStore(new IDBFactory());
    await source.put({ companyKey: KEY, record: recordOf(await researched()) });
    await source.put({ companyKey: OTHER, record: recordOf(await researched("Globex Example")) });
    const text = await exportLocalData(stores(source), NOW);
    expect(JSON.parse(text).stores["employer-research"].research).toHaveLength(2);

    const target = indexedDbResearchStore(new IDBFactory());
    const result = await importLocalData(stores(target), text);

    expect(result.restored).toEqual(expect.arrayContaining(["employer-research"]));
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
    const restored = await target.get(KEY);
    expect(restored?.researchedOn).toBe("2026-12-12");
    expect(restored?.signals[0]).toMatchObject({ state: "known", citation: { url: "https://news.example.invalid/headcount", retrievedOn: "2026-12-12" } });
  });

  it("contains no key and no field that the research format does not name", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: KEY, record: recordOf(await researched()) });
    const withKey = webLocalDataStores({ storage: memoryStorage({ "job-radar.web.keys": JSON.stringify({ ANTHROPIC_API_KEY: PLACEHOLDER_KEY }) }), markStore: memoryMarkStore(), researchStore: store });

    const text = await exportLocalData(withKey, NOW);

    expect(text).not.toContain(PLACEHOLDER_KEY);
    const [entry] = JSON.parse(text).stores["employer-research"].research;
    expect(Object.keys(entry).sort()).toEqual(["companyKey", "record"]);
    expect(Object.keys(entry.record).sort()).toEqual(["company", "disputes", "model", "promptVersion", "researchedOn", "signals", "usage"]);
  });

  it("replaces what the target held", async () => {
    const source = indexedDbResearchStore(new IDBFactory());
    await source.put({ companyKey: KEY, record: recordOf(await researched()) });
    const target = indexedDbResearchStore(new IDBFactory());
    await target.put({ companyKey: "name:stale", record: recordOf(await researched()) });

    await importLocalData(stores(target), await exportLocalData(stores(source), NOW));

    await expect(target.get("name:stale")).resolves.toBeUndefined();
    await expect(target.get(KEY)).resolves.toBeDefined();
  });

  it("has no section while there is no research", async () => {
    const text = await exportLocalData(stores(researchStoreOn(memoryDocumentStore())), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("employer-research");
  });

  it.each<[string, (record: Record<string, any>) => unknown]>([
    ["a known signal without a source", (record) => ({ ...record, signals: [{ id: "size", state: "known", finding: "50-250" }, ...record["signals"].slice(1)] })],
    ["a source that is no web address", (record) => ({ ...record, signals: [{ ...record["signals"][0], citation: { ...record["signals"][0].citation, url: "ftp://files.example.invalid/a" } }, ...record["signals"].slice(1)] })],
    ["a field that is no part of the format", (record) => ({ ...record, apiKey: PLACEHOLDER_KEY })],
    ["a research day that is no day", (record) => ({ ...record, researchedOn: "2026-13-40" })],
  ])("rejects %s before anything is replaced", async (_name, change) => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: "name:kept", record: recordOf(await researched()) });
    const before = await store.dataset();
    const record = JSON.parse(JSON.stringify(recordOf(await researched())));

    await expect(importLocalData(stores(store), file({ schemaVersion: 1, research: [{ companyKey: KEY, record: change(record) }] }))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });

  it("rejects a newer research format and a newer export format before anything is replaced", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: KEY, record: recordOf(await researched()) });
    const before = await store.dataset();

    await expect(importLocalData(stores(store), file({ schemaVersion: 2, research: [] }))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(importLocalData(stores(store), file({ schemaVersion: 1, research: [] }, 99))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});
