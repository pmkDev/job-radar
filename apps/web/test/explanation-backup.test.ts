import { EXPLANATION_PROMPT_VERSION, explanationStoreOn, memoryDocumentStore, parseProfile, PROFILE_SCHEMA_VERSION, type ExplanationCacheKeyInput, type ExplanationStore, type FitExplanation } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { explanationStoreDeclaration } from "../src/indexeddb-explanations.js";
import { indexedDbExplanationStore, indexedDbProfileStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { rerankCacheDeclaration } from "../src/indexeddb-rerank-cache.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";
import { openPositionStoreDeclaration } from "../src/indexeddb-open-positions.js";
import { applicationStoreDeclaration } from "../src/indexeddb-applications.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);

/** Invented data only. */
const key = (changes: Partial<ExplanationCacheKeyInput> = {}): ExplanationCacheKeyInput => ({ postingId: "fakeboard:p1", textHash: "0123456789abcdef", profileVersion: 3, variantId: "lead", promptVersion: EXPLANATION_PROMPT_VERSION, model: "claude-sonnet-5-5", ...changes });
const explanation = (changes: Partial<FitExplanation> = {}): FitExplanation => ({
  mustHavesMet: [{ requirement: "People leadership", quote: "led a team of engineers", factId: "pos-lead", factText: "position Team Lead, Marblefield Example AG", quoteRange: { start: 10, end: 33 }, status: "unchecked", problems: [] }],
  mustHavesMissing: ["Customer success operations"],
  niceToHavesMet: [],
  niceToHavesMissing: ["Open source"],
  suggestedSkills: [{ skill: "Mentoring", reason: "The profile shows eight engineers led.", quote: "mentor junior engineers", quoteRange: { start: 40, end: 63 }, quoteInPosting: true }],
  impression: "A close fit.",
  score: 82,
  promptVersion: EXPLANATION_PROMPT_VERSION,
  model: "claude-sonnet-5-5",
  textCut: false,
  usage: { inputTokens: 900, outputTokens: 200 },
  ...changes,
});

const stores = (explanationStore: ExplanationStore) => webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), explanationStore });
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { explanations: section } });

describe("the explanation store in IndexedDB", () => {
  it("holds nothing in a new browser", async () => {
    const store = indexedDbExplanationStore(new IDBFactory());
    await expect(store.get(key())).resolves.toBeUndefined();
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: 1, explanations: [] });
  });

  it("keeps an explanation by its key, also for a store opened later", async () => {
    const factory = new IDBFactory();
    await indexedDbExplanationStore(factory).put({ ...key(), explanation: explanation() });
    const later = indexedDbExplanationStore(factory);
    await expect(later.get(key())).resolves.toEqual(explanation());
    for (const change of [{ postingId: "fakeboard:p2" }, { textHash: "fedcba9876543210" }, { profileVersion: 4 }, { variantId: "platform" }, { promptVersion: "explanation@0" }, { model: "claude-haiku-5-5" }]) {
      await expect(later.get(key(change))).resolves.toBeUndefined();
    }
  });

  it("reads a damaged entry as missing, and a new explanation replaces it", async () => {
    const factory = new IDBFactory();
    const store = indexedDbExplanationStore(factory);
    await store.put({ ...key(), explanation: explanation() });
    const raw = documentStoreIn(userDataDatabase(factory), explanationStoreDeclaration.name);
    const [id] = await raw.ids();
    await raw.put(id!, "not an entry");
    await expect(store.get(key())).resolves.toBeUndefined();
    await store.put({ ...key(), explanation: explanation({ score: 12 }) });
    expect((await store.get(key()))?.score).toBe(12);
  });

  it("fails with a JobRadarError where the database cannot be opened", async () => {
    const store = indexedDbExplanationStore({ open: () => { throw new DOMException("blocked", "SecurityError"); } });
    await expect(store.get(key())).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("is added to a database that held the other stores, and keeps them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration, openPositionStoreDeclaration, applicationStoreDeclaration], factory);
    await documentStoreIn(old, "labels").put("kept", { note: "from version 6" });
    await indexedDbExplanationStore(factory).put({ ...key(), explanation: explanation() });
    await expect(documentStoreIn(userDataDatabase(factory), "labels").get("kept")).resolves.toEqual({ note: "from version 6" });
    await expect(indexedDbExplanationStore(factory).get(key())).resolves.toEqual(explanation());
  });
});

describe("the explanations in the backup", () => {
  it("survive an export and import round trip into an empty store", async () => {
    const source = indexedDbExplanationStore(new IDBFactory());
    await source.put({ ...key(), explanation: explanation() });
    await source.put({ ...key({ variantId: "platform" }), explanation: explanation({ score: 40, textCut: true }) });
    const text = await exportLocalData(stores(source), NOW);
    expect(JSON.parse(text).stores.explanations.explanations).toHaveLength(2);

    const target = indexedDbExplanationStore(new IDBFactory());
    const result = await importLocalData(stores(target), text);
    expect(result.restored).toEqual(expect.arrayContaining(["explanations"]));
    await expect(target.get(key())).resolves.toEqual(explanation());
    await expect(target.get(key({ variantId: "platform" }))).resolves.toEqual(explanation({ score: 40, textCut: true }));
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
  });

  it("replace what the target held", async () => {
    const source = indexedDbExplanationStore(new IDBFactory());
    await source.put({ ...key(), explanation: explanation() });
    const target = indexedDbExplanationStore(new IDBFactory());
    await target.put({ ...key({ postingId: "fakeboard:stale" }), explanation: explanation() });
    await importLocalData(stores(target), await exportLocalData(stores(source), NOW));
    await expect(target.get(key({ postingId: "fakeboard:stale" }))).resolves.toBeUndefined();
  });

  it("have no section while there are none", async () => {
    const text = await exportLocalData(stores(explanationStoreOn(memoryDocumentStore())), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("explanations");
  });

  it("are found again after a restore into an empty browser, whose profile keeps its version", async () => {
    const factory = new IDBFactory();
    const profileStore = indexedDbProfileStore(factory);
    const profile = await profileStore.save(parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: "backup-tests", profileVersion: 1, master: { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] }, variants: [] }));
    const explanationStore = indexedDbExplanationStore(factory);
    await explanationStore.put({ ...key({ profileVersion: profile.profileVersion }), explanation: explanation() });
    const text = await exportLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), profileStore, explanationStore }), NOW);

    const emptyFactory = new IDBFactory();
    const target = { profileStore: indexedDbProfileStore(emptyFactory), explanationStore: indexedDbExplanationStore(emptyFactory) };
    await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), ...target }), text);

    const restored = await target.profileStore.load();
    expect(restored?.profileVersion).toBe(profile.profileVersion);
    await expect(target.explanationStore.get(key({ profileVersion: restored!.profileVersion }))).resolves.toEqual(explanation());
  });

  it.each<[string, unknown]>([
    ["an invalid score", { schemaVersion: 1, explanations: [{ ...key(), explanation: explanation({ score: 101 }) }] }],
    ["a model that differs from the key's", { schemaVersion: 1, explanations: [{ ...key(), explanation: explanation({ model: "other-model" }) }] }],
    ["a newer explanation format", { schemaVersion: 2, explanations: [] }],
    ["the same key twice", { schemaVersion: 1, explanations: [{ ...key(), explanation: explanation() }, { ...key(), explanation: explanation() }] }],
    ["a statement with an unknown status", { schemaVersion: 1, explanations: [{ ...key(), explanation: { ...explanation(), mustHavesMet: [{ ...explanation().mustHavesMet[0], status: "plausible" }] } }] }],
  ])("reject %s before anything is replaced", async (_name, section) => {
    const store = explanationStoreOn(memoryDocumentStore());
    await store.put({ ...key({ postingId: "fakeboard:kept" }), explanation: explanation() });
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file(section))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });

  it("reject a file of a newer export format before anything is replaced", async () => {
    const store = explanationStoreOn(memoryDocumentStore());
    await store.put({ ...key(), explanation: explanation() });
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file({ schemaVersion: 1, explanations: [] }, 99))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});
