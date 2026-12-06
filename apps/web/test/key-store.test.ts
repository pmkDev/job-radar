import { describe, expect, it } from "vitest";
import { KEYS_STORAGE_KEY, loadKeys, saveKeys } from "../src/key-store.js";
import { KEY } from "./support/keyed-plugin.js";
import { memoryStorage } from "./support/memory-storage.js";

describe("key store", () => {
  it("round-trips keys by variable name", () => {
    const storage = memoryStorage();
    saveKeys(storage, { JOB_RADAR_BA_API_KEY: KEY });
    expect(loadKeys(storage)).toEqual({ JOB_RADAR_BA_API_KEY: KEY });
    expect([...storage.values.keys()]).toEqual([KEYS_STORAGE_KEY]);
  });

  it.each([
    ["nothing stored", undefined],
    ["text that is not JSON", "{oops"],
    ["a list", "[]"],
  ])("loads no keys for %s", (_name, stored) => {
    expect(loadKeys(memoryStorage(stored === undefined ? {} : { [KEYS_STORAGE_KEY]: stored }))).toEqual({});
  });

  it("drops values that are not text or are blank", () => {
    const storage = memoryStorage({ [KEYS_STORAGE_KEY]: JSON.stringify({ A: KEY, B: 1, C: "  ", D: null }) });
    expect(loadKeys(storage)).toEqual({ A: KEY });
  });

  it("never loads from a blocked storage and says so without the key when saving fails", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error(`cannot store ${KEY}`); } };
    expect(loadKeys(blocked)).toEqual({});
    expect(() => saveKeys(blocked, { A: KEY })).toThrow(/cannot be saved/);
    try {
      saveKeys(blocked, { A: KEY });
    } catch (error) {
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(KEY);
    }
    expect(() => saveKeys(undefined, { A: KEY })).toThrow(/cannot be saved/);
  });
});
