import { applicationStoreOn, memoryDocumentStore, type DemotionPattern } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { DEMOTION_PATTERNS_STORAGE_KEY, loadDemotionPatterns, saveDemotionPatterns } from "../src/demotion-pattern-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);

const list: DemotionPattern[] = [
  { id: "people-management", label: "People management", patterns: ["people management", "disciplinary responsibility"], weight: 12, enabled: true },
  { id: "founder-mindset", label: "Founder mindset", patterns: ["founder mindset"], weight: 5, enabled: false },
];

const browser = (values: Record<string, string> = {}) => {
  const storage = memoryStorage(values);
  return { storage, stores: webLocalDataStores({ storage, markStore: memoryMarkStore(), applicationStore: applicationStoreOn(memoryDocumentStore()) }) };
};
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "demotion-patterns": section } });

describe("the demotion patterns in the storage", () => {
  it("come back as saved, and a browser without any holds none", () => {
    const { storage } = browser();
    expect(loadDemotionPatterns(storage)).toEqual({});
    saveDemotionPatterns(storage, list);
    expect(loadDemotionPatterns(storage)).toEqual({ list });
  });

  it("report a stored text that cannot be used, and leave it as it is", () => {
    const { storage } = browser({ [DEMOTION_PATTERNS_STORAGE_KEY]: "{not json" });
    expect(loadDemotionPatterns(storage).problem).toMatch(/not valid JSON/);
    const { storage: broad } = browser({ [DEMOTION_PATTERNS_STORAGE_KEY]: JSON.stringify([{ ...list[0], patterns: [".*"] }]) });
    expect(loadDemotionPatterns(broad).problem).toMatch(/too broad/);
  });

  it("refuse to save a list that does not pass the check", () => {
    const { storage } = browser();
    expect(() => saveDemotionPatterns(storage, [{ ...list[0]!, patterns: ["(oops"] }])).toThrow(/regular expression/);
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
  });

  it("refuse to save without browser storage", () => {
    expect(() => saveDemotionPatterns(undefined, list)).toThrow(/cannot be saved/);
  });
});

describe("the demotion patterns in the backup", () => {
  it("survive an export and import round trip, switched-off entries too", async () => {
    const source = browser();
    saveDemotionPatterns(source.storage, list);
    const text = await exportLocalData(source.stores, NOW);
    expect(JSON.parse(text).stores["demotion-patterns"]).toEqual(list);

    const target = browser();
    saveDemotionPatterns(target.storage, [{ id: "stale-entry", label: "Stale", patterns: ["stale entry"], weight: 3, enabled: true }]);
    const result = await importLocalData(target.stores, text);
    expect(result.restored).toContain("demotion-patterns");
    expect(loadDemotionPatterns(target.storage)).toEqual({ list });
  });

  it("have no section while none were ever saved", async () => {
    const text = await exportLocalData(browser().stores, NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("demotion-patterns");
  });

  it("restore an emptied list as empty", async () => {
    const source = browser();
    saveDemotionPatterns(source.storage, []);
    const text = await exportLocalData(source.stores, NOW);
    const target = browser();
    saveDemotionPatterns(target.storage, list);
    await importLocalData(target.stores, text);
    expect(loadDemotionPatterns(target.storage)).toEqual({ list: [] });
  });

  it.each([
    ["an entry that is no object", [1]],
    ["a pattern that is no regular expression", [{ ...list[0], patterns: ["(oops"] }]],
    ["a pattern that is too broad", [{ ...list[0], patterns: [".*"] }]],
    ["a weight out of range", [{ ...list[0], weight: 99 }]],
    ["an id used twice", [list[0], list[0]]],
    ["a section that is no list", { entries: list }],
  ])("reject %s before anything is replaced", async (_name, section) => {
    const { storage, stores } = browser();
    saveDemotionPatterns(storage, list);
    await expect(importLocalData(stores, file(section))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect(loadDemotionPatterns(storage)).toEqual({ list });
  });

  it("are left out of a backup restore into an app without an application log", async () => {
    const source = browser();
    saveDemotionPatterns(source.storage, list);
    const text = await exportLocalData(source.stores, NOW);
    const storage = memoryStorage();
    const result = await importLocalData(webLocalDataStores({ storage, markStore: memoryMarkStore() }), text);
    expect(result.ignored).toContain("demotion-patterns");
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
  });
});
