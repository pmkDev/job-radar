import { applicationAnswerStoreOn, memoryDocumentStore, type ApplicationAnswer, type ApplicationAnswerStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbApplicationAnswerStore } from "../src/indexeddb-profile-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);

/** Invented data only. */
const answer = (text = "I led a team of eight engineers."): ApplicationAnswer => ({
  language: "en",
  sentences: [{ text, factIds: ["pos-lead"], factTexts: ["position Team Lead, Marblefield Example AG"], status: "supported", problems: [] }],
  promptVersion: "application-answer@1",
  schemaVersion: 1,
  model: "claude-sonnet-5-5",
});
const input = (id: string, applicationId: string) => ({ id, applicationId, question: "Why do you want to work with us?", answer: answer(), savedAt: "2026-12-12T10:00:00.000Z" });
const stores = (answerStore: ApplicationAnswerStore) => webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), answerStore });
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "application-answers": section } });

describe("the application answers in IndexedDB", () => {
  it("hold nothing in a new browser", async () => {
    const store = indexedDbApplicationAnswerStore(new IDBFactory());
    await expect(store.listFor("fakeboard:p1")).resolves.toEqual([]);
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: 1, answers: [] });
  });

  it("list per application, keep versions and read back equal in a store opened later", async () => {
    const factory = new IDBFactory();
    const store = indexedDbApplicationAnswerStore(factory);
    const saved = await store.save(input("a1", "fakeboard:p1"));
    await store.save(input("a2", "fakeboard:p2"));
    const edited = await store.edit("a1", answer("I led eight engineers."), "2026-12-12T11:00:00.000Z");
    const later = indexedDbApplicationAnswerStore(factory);
    await expect(later.listFor("fakeboard:p1")).resolves.toEqual([edited]);
    expect(edited?.versions[0]).toEqual(saved.versions[0]);
    expect(edited?.versions).toHaveLength(2);
    await expect(later.listFor("fakeboard:p2")).resolves.toHaveLength(1);
  });
});

describe("the application answers in the backup", () => {
  it("survive an export and import round trip, with their versions", async () => {
    const source = indexedDbApplicationAnswerStore(new IDBFactory());
    await source.save(input("a1", "fakeboard:p1"));
    await source.edit("a1", answer("I led eight engineers."), "2026-12-12T11:00:00.000Z");
    const text = await exportLocalData(stores(source), NOW);
    expect(JSON.parse(text).stores["application-answers"].answers).toHaveLength(1);

    const target = indexedDbApplicationAnswerStore(new IDBFactory());
    await target.save(input("stale", "fakeboard:p9"));
    const result = await importLocalData(stores(target), text);
    expect(result.restored).toContain("application-answers");
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
  });

  it("have no section while there are none", async () => {
    const text = await exportLocalData(stores(applicationAnswerStoreOn(memoryDocumentStore())), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("application-answers");
  });

  it.each([
    ["an invalid answer", { schemaVersion: 1, answers: [{ schemaVersion: 1, id: "a9", applicationId: "fakeboard:p1", question: "Why?", versions: [] }] }],
    ["a newer answer format", { schemaVersion: 2, answers: [] }],
  ])("reject %s before anything is replaced", async (_name, section) => {
    const store = indexedDbApplicationAnswerStore(new IDBFactory());
    await store.save(input("a1", "fakeboard:p1"));
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file(section))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});
