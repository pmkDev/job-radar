import { applicationStoreOn, memoryDocumentStore } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { IGNORED_SUGGESTIONS_STORAGE_KEY, loadIgnoredSuggestions, saveIgnoredSuggestions } from "../src/ignored-suggestion-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 13, 12);
const browser = (values: Record<string, string> = {}) => {
  const storage = memoryStorage(values);
  return { storage, stores: webLocalDataStores({ storage, markStore: memoryMarkStore(), applicationStore: applicationStoreOn(memoryDocumentStore()) }) };
};

describe("the ignored pattern suggestions", () => {
  it("come back as saved, and report a stored text that cannot be used", () => {
    const { storage } = browser();
    expect(loadIgnoredSuggestions(storage)).toEqual({ keys: [] });
    saveIgnoredSuggestions(storage, ["people management", "on call"]);
    expect(loadIgnoredSuggestions(storage)).toEqual({ keys: ["people management", "on call"] });
    expect(loadIgnoredSuggestions(browser({ [IGNORED_SUGGESTIONS_STORAGE_KEY]: "[1]" }).storage).problem).toMatch(/list of non-empty texts/);
    expect(() => saveIgnoredSuggestions(undefined, ["x"])).toThrow(/cannot be saved/);
  });

  it("survive a backup round trip, so that an ignored suggestion stays ignored", async () => {
    const source = browser();
    saveIgnoredSuggestions(source.storage, ["people management"]);
    const text = await exportLocalData(source.stores, NOW);
    expect(JSON.parse(text).stores["ignored-pattern-suggestions"]).toEqual(["people management"]);
    const target = browser();
    await importLocalData(target.stores, text);
    expect(loadIgnoredSuggestions(target.storage).keys).toEqual(["people management"]);
  });

  it("are rejected before anything is replaced when the section is damaged", async () => {
    const target = browser();
    saveIgnoredSuggestions(target.storage, ["kept"]);
    const file = JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-13T12:00:00.000Z", stores: { "ignored-pattern-suggestions": [3] } });
    await expect(importLocalData(target.stores, file)).rejects.toThrow();
    expect(loadIgnoredSuggestions(target.storage).keys).toEqual(["kept"]);
  });
});
