import { applicationFor, applicationStoreOn, createApplicationWithCv, cvVersionStoreOn, memoryDocumentStore, type CvVersionStore, type StructuredCv } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { cvVersionStoreDeclaration } from "../src/indexeddb-cv-versions.js";
import { indexedDbApplicationStore, indexedDbCvVersionStore, indexedDbProfileStore, labelStoreDeclaration, profileStoreDeclaration } from "../src/indexeddb-profile-store.js";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);

/** Invented data only. */
const cv = (changes: Partial<StructuredCv> = {}): StructuredCv => ({
  schemaVersion: 1,
  promptVersion: "cv-generation@1",
  model: "claude-sonnet-5-5",
  language: "en",
  headings: { summary: "Summary", experience: "Experience", skills: "Skills", education: "Education", languages: "Languages" },
  contact: [{ kind: "name", value: "Alex Example" }],
  sections: [{ kind: "experience", lines: [{ text: "Led a team of eight engineers.", factIds: ["pos-lead"] }, { text: "Hired four engineers.", factIds: ["pos-lead"] }] }],
  ...changes,
});
const posting = { id: "fakeboard:p1", sourceId: "fakeboard", source: "Fakeboard", company: "Brightloom Example GmbH", title: "Fleet Tools Lead", locations: [], workModel: "unknown" as const, remote: false };

const stores = (cvVersionStore: CvVersionStore, extra: Parameters<typeof webLocalDataStores>[0]["storage"] = memoryStorage()) => webLocalDataStores({ storage: extra, markStore: memoryMarkStore(), cvVersionStore });
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "cv-versions": section } });

describe("the CV version store in IndexedDB", () => {
  it("keeps a version for a store opened later, and is found from the application", async () => {
    const factory = new IDBFactory();
    const applications = indexedDbApplicationStore(factory);
    const id = await indexedDbCvVersionStore(factory).save({ postingId: "fakeboard:p1", variantId: "lead", cv: cv(), confirmedLines: [{ section: 0, line: 1 }] });
    const later = indexedDbCvVersionStore(factory);
    await expect(later.get(id)).resolves.toMatchObject({ id, cv: cv(), confirmedLines: [{ section: 0, line: 1 }] });
    const created = await createApplicationWithCv(applications, later, applicationFor({ snapshot: posting, text: "Text.", appliedOn: "2026-12-10" }));
    expect(created.cvVersionId).toBe(id);
    expect((await indexedDbApplicationStore(factory).get("fakeboard:p1"))?.cvVersionId).toBe(id);
  });

  it("is added to a database that held earlier stores, and keeps them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration], factory);
    await documentStoreIn(old, "labels").put("kept", { note: "from version 2" });
    expect(cvVersionStoreDeclaration.since).toBe(12);
    await indexedDbCvVersionStore(factory).save({ postingId: "fakeboard:p1", cv: cv() });
    await expect(documentStoreIn(indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, cvVersionStoreDeclaration], factory), "labels").get("kept")).resolves.toEqual({ note: "from version 2" });
  });

  it("fails with a JobRadarError where the database cannot be opened", async () => {
    const store = indexedDbCvVersionStore({ open: () => { throw new DOMException("blocked", "SecurityError"); } });
    await expect(store.get("cv-1")).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});

describe("the CV versions in the backup", () => {
  it("survive an export and import round trip, with the link of the application", async () => {
    const sourceFactory = new IDBFactory();
    const source = indexedDbCvVersionStore(sourceFactory);
    const sourceApplications = indexedDbApplicationStore(sourceFactory);
    await source.save({ postingId: "fakeboard:p1", cv: cv() });
    await createApplicationWithCv(sourceApplications, source, applicationFor({ snapshot: posting, text: "Text.", appliedOn: "2026-12-10" }));
    const sourceStores = webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), applicationStore: sourceApplications, cvVersionStore: source });
    const text = await exportLocalData(sourceStores, NOW);
    expect(JSON.parse(text).stores["cv-versions"].versions).toHaveLength(1);

    const targetFactory = new IDBFactory();
    const target = indexedDbCvVersionStore(targetFactory);
    const targetApplications = indexedDbApplicationStore(targetFactory);
    const result = await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), applicationStore: targetApplications, cvVersionStore: target }), text);
    expect(result.restored).toEqual(expect.arrayContaining(["cv-versions", "applications"]));
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
    const linked = (await targetApplications.get("fakeboard:p1"))?.cvVersionId;
    expect(linked).toBeDefined();
    await expect(target.get(linked!)).resolves.toMatchObject({ cv: cv() });
  });

  it("replace what the target held", async () => {
    const source = indexedDbCvVersionStore(new IDBFactory());
    const kept = await source.save({ postingId: "fakeboard:p1", cv: cv() });
    const target = indexedDbCvVersionStore(new IDBFactory());
    const stale = await target.save({ postingId: "fakeboard:stale", cv: cv() });
    await importLocalData(stores(target), await exportLocalData(stores(source), NOW));
    await expect(target.get(stale)).resolves.toBeUndefined();
    await expect(target.get(kept)).resolves.toBeDefined();
  });

  it("have no section while there are none", async () => {
    const text = await exportLocalData(stores(cvVersionStoreOn(memoryDocumentStore())), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("cv-versions");
  });

  it("never contain a key, also where the browser holds some", async () => {
    const aiKey = "placeholder-ai-key";
    const storage = memoryStorage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: aiKey }) });
    const store = cvVersionStoreOn(memoryDocumentStore());
    await store.save({ postingId: "fakeboard:p1", cv: cv() });
    const text = await exportLocalData(stores(store, storage), NOW);
    expect(text).not.toContain(aiKey);
    expect(text).not.toContain(KEYS_STORAGE_KEY);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a line without a fact id", async () => ({ schemaVersion: 1, versions: [{ ...(await valid()), cv: cv({ sections: [{ kind: "experience", lines: [{ text: "x", factIds: [] }] }] }) }] })],
    ["a confirmed line outside the CV", async () => ({ schemaVersion: 1, versions: [{ ...(await valid()), confirmedLines: [{ section: 4, line: 0 }] }] })],
    ["a newer CV version format", async () => ({ schemaVersion: 2, versions: [] })],
    ["the same id twice", async () => ({ schemaVersion: 1, versions: [await valid(), await valid()] })],
  ])("reject %s before anything is replaced", async (_name, section) => {
    const store = cvVersionStoreOn(memoryDocumentStore());
    await store.save({ postingId: "fakeboard:kept", cv: cv() });
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file(await section()))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });

  it("reject a file of a newer export format before anything is replaced", async () => {
    const store = cvVersionStoreOn(memoryDocumentStore());
    await store.save({ postingId: "fakeboard:kept", cv: cv() });
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file({ schemaVersion: 1, versions: [] }, 99))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});

async function valid() {
  const store = cvVersionStoreOn(memoryDocumentStore(), { newId: () => "cv-1" });
  await store.save({ postingId: "fakeboard:p1", cv: cv() });
  return (await store.dataset()).versions[0]!;
}
