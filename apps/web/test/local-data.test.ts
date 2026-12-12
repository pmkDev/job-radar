import { describe, expect, it } from "vitest";
import { exportLocalData, importLocalData, LOCAL_DATA_FORMAT, LOCAL_DATA_VERSION, localDataStore, type LocalDataStore } from "../src/local-data.js";

/** A store of one number that only takes even numbers; `held` is what it holds, `writes` how often it was written. */
function evenStore(id: string, held?: number): LocalDataStore & { held: number | undefined; writes: number } {
  const state = { held, writes: 0 };
  const store = localDataStore<number>({
    id,
    read: async () => state.held,
    parse(data) {
      if (typeof data !== "number" || data % 2 !== 0) throw new Error("not an even number");
      return data;
    },
    write: async (data) => {
      state.held = data;
      state.writes += 1;
    },
  });
  return Object.defineProperties(store, { held: { get: () => state.held }, writes: { get: () => state.writes } }) as LocalDataStore & { held: number | undefined; writes: number };
}

const NOW = Date.UTC(2026, 11, 6, 12);
const file = (stores: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ format: LOCAL_DATA_FORMAT, formatVersion: LOCAL_DATA_VERSION, exportedAt: "2026-12-06T12:00:00.000Z", stores, ...extra });

describe("exporting", () => {
  it("writes a versioned file with a section for every store that holds something", async () => {
    const text = await exportLocalData([evenStore("alpha", 2), evenStore("beta"), evenStore("gamma", 4)], NOW);

    expect(JSON.parse(text)).toEqual({ format: LOCAL_DATA_FORMAT, formatVersion: LOCAL_DATA_VERSION, exportedAt: "2026-12-06T12:00:00.000Z", stores: { alpha: 2, gamma: 4 } });
  });

  it("names the store that cannot be read and exports nothing", async () => {
    const broken = localDataStore<number>({ id: "broken", read: () => Promise.reject(new Error("damaged")), parse: Number, write: async () => undefined });

    await expect(exportLocalData([evenStore("alpha", 2), broken], NOW)).rejects.toThrow(/"broken".*damaged/);
  });

  it("refuses two stores with one id and an id that is no section name", async () => {
    await expect(exportLocalData([evenStore("alpha"), evenStore("alpha")], NOW)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(exportLocalData([evenStore("Not Valid")], NOW)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});

describe("importing", () => {
  it("round-trips: what one set of stores exports, an empty set of stores takes", async () => {
    const text = await exportLocalData([evenStore("alpha", 2), evenStore("beta", 6)], NOW);
    const [alpha, beta] = [evenStore("alpha"), evenStore("beta")];

    await expect(importLocalData([alpha, beta], text)).resolves.toEqual({ restored: ["alpha", "beta"], ignored: [] });
    expect([alpha.held, beta.held]).toEqual([2, 6]);
  });

  it("does not mind a store that is missing from the file, and leaves its data alone", async () => {
    const [alpha, beta] = [evenStore("alpha", 8), evenStore("beta", 10)];

    await expect(importLocalData([alpha, beta], file({ alpha: 2 }))).resolves.toEqual({ restored: ["alpha"], ignored: [] });
    expect([alpha.held, beta.held]).toEqual([2, 10]);
  });

  it("ignores and reports a section of a store this version does not know, so that a store added later needs no new file structure", async () => {
    const alpha = evenStore("alpha");

    await expect(importLocalData([alpha], file({ alpha: 2, applications: [{ id: "x" }] }))).resolves.toEqual({ restored: ["alpha"], ignored: ["applications"] });
    expect(alpha.held).toBe(2);
  });

  it.each([
    ["text that is no JSON", "{ nope"],
    ["JSON that is no export", JSON.stringify({ hello: "world" })],
    ["a list", "[]"],
    ["another kind of export", JSON.stringify({ format: "something-else", formatVersion: 1, stores: {} })],
    ["a file without a version", JSON.stringify({ format: LOCAL_DATA_FORMAT, stores: {} })],
    ["a file without stores", JSON.stringify({ format: LOCAL_DATA_FORMAT, formatVersion: 1 })],
  ])("reports %s and changes nothing", async (_name, text) => {
    const alpha = evenStore("alpha", 8);

    await expect(importLocalData([alpha], text)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect([alpha.held, alpha.writes]).toEqual([8, 0]);
  });

  it("reports a file of a newer version with the reason and changes nothing", async () => {
    const alpha = evenStore("alpha", 8);

    await expect(importLocalData([alpha], file({ alpha: 2 }, { formatVersion: LOCAL_DATA_VERSION + 1 }))).rejects.toThrow(/newer version.*update the app/);
    expect([alpha.held, alpha.writes]).toEqual([8, 0]);
  });

  it("checks every section before it writes any: one damaged section leaves all stores as they were", async () => {
    const [alpha, beta] = [evenStore("alpha", 8), evenStore("beta", 10)];

    await expect(importLocalData([alpha, beta], file({ alpha: 2, beta: 3 }))).rejects.toThrow(/"beta".*nothing was changed.*not an even number/);
    expect([alpha.held, alpha.writes, beta.held, beta.writes]).toEqual([8, 0, 10, 0]);
  });

  it("says what was restored when a write fails midway", async () => {
    const failing = localDataStore<number>({ id: "failing", read: async () => undefined, parse: Number, write: () => Promise.reject(new Error("disk full")) });

    await expect(importLocalData([evenStore("alpha"), failing], file({ alpha: 2, failing: 4 }))).rejects.toThrow(/"failing".*already restored: alpha.*disk full/);
  });
});
