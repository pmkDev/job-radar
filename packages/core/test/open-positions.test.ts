import { describe, expect, it } from "vitest";
import {
  memoryDocumentStore,
  MIN_TREND_OBSERVATIONS,
  MIN_TREND_SPAN_DAYS,
  openPositionCounts,
  openPositionStoreOn,
  openPositionTrend,
  parseOpenPositionDataset,
  recordOpenPositions,
  TREND_MAX_AGE_DAYS,
  type OpenPositionEntry,
  type SourceStatus,
} from "@job-radar/core";

/** Invented run results. */
const status = (fields: Partial<SourceStatus> = {}): SourceStatus => ({
  source: "acmeboard",
  label: "Acme Board",
  kind: "board",
  state: "ok",
  jobs: 0,
  requests: 1,
  pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 },
  bytes: 0,
  dropped: 0,
  errors: [],
  ...fields,
});


describe("openPositionCounts", () => {
  const north = { company: "name:northwindrobotics", open: 3 };
  const globex = { company: "name:globexlabs", open: 1 };

  it("takes the counts of a complete board source", () => {
    expect(openPositionCounts({ sources: [status({ openPositions: [north, globex] })] })).toEqual([north, globex]);
  });

  it("still records for a board whose jobs the region, age or role filter left out of the view", () => {
    const filtered = status({ openPositions: [north], filtered: { age: 1, region: 40, role: 2, duplicates: 1 } });
    expect(openPositionCounts({ sources: [filtered] })).toEqual([north]);
  });

  it("records nothing for a failed, partial, limited or lossy source", () => {
    for (const broken of [
      status({ state: "error" }),
      status({ state: "partial" }),
      status({ state: "skipped" }),
      status({ note: "Stopped at the page limit" }),
      status({ dropped: 1 }),
    ]) {
      expect(openPositionCounts({ sources: [{ ...broken, openPositions: [north, { company: "name:gone", open: 0 }] }] })).toEqual([]);
    }
    expect(openPositionCounts({ sources: [status()] })).toEqual([]);
  });

  it("records a company that vanished from a complete source as zero", () => {
    const vanished = { company: "name:goneworks", open: 0 };
    expect(openPositionCounts({ sources: [status({ openPositions: [north, vanished] })] })).toEqual([north, vanished]);
  });

  it("does not record that zero while a source that did not answer fully listed the company", () => {
    const sources = [
      status({ openPositions: [{ company: north.company, open: 0 }] }),
      status({ source: "otherboard", state: "partial", openPositions: [north] }),
    ];
    expect(openPositionCounts({ sources })).toEqual([]);
  });

  it("leaves an aggregator out and adds up one company on two complete sources", () => {
    const sources = [
      status({ openPositions: [{ company: north.company, open: 2 }] }),
      status({ source: "otherboard", openPositions: [{ company: north.company, open: 1 }] }),
      status({ source: "searchsite", kind: "aggregator", openPositions: [{ company: "name:other", open: 9 }] }),
    ];
    expect(openPositionCounts({ sources })).toEqual([north]);
  });
});

describe("recordOpenPositions", () => {
  it("replaces the entry of the same day instead of adding one, and keeps the days in order", () => {
    const first = recordOpenPositions([{ day: "2026-12-05", open: 4 }], 7, "2026-12-03");
    expect(recordOpenPositions(first, 9, "2026-12-05")).toEqual([
      { day: "2026-12-03", open: 7 },
      { day: "2026-12-05", open: 9 },
    ]);
  });

  it("drops entries older than 24 months and keeps the one on the same date two years back", () => {
    const entries = [
      { day: "2024-12-11", open: 1 },
      { day: "2024-12-12", open: 2 },
      { day: "2025-06-01", open: 3 },
    ];
    expect(recordOpenPositions(entries, 5, "2026-12-12").map(({ day }) => day)).toEqual(["2024-12-12", "2025-06-01", "2026-12-12"]);
  });

  it("counts 24 months back to the end of a shorter month", () => {
    const entries = [
      { day: "2024-02-28", open: 1 },
      { day: "2024-02-29", open: 2 },
      { day: "2024-03-01", open: 3 },
    ];
    expect(recordOpenPositions(entries, 5, "2026-02-28").map(({ day }) => day)).toEqual(["2024-02-28", "2024-02-29", "2024-03-01", "2026-02-28"]);
    expect(recordOpenPositions(entries, 5, "2026-03-01").map(({ day }) => day)).toEqual(["2024-03-01", "2026-03-01"]);
  });
});

describe("openPositionTrend", () => {
  const entries = (...pairs: [string, number][]): OpenPositionEntry[] => pairs.map(([day, open]) => ({ day, open }));

  it(`is not enough data with fewer than ${MIN_TREND_OBSERVATIONS} observations`, () => {
    expect(MIN_TREND_OBSERVATIONS).toBe(3);
    expect(openPositionTrend(entries(["2026-10-01", 5], ["2026-12-01", 9]), "2026-12-02")).toEqual({ kind: "not-enough-data" });
    expect(openPositionTrend([], "2026-12-02")).toEqual({ kind: "not-enough-data" });
  });

  it(`is not enough data when the observations span fewer than ${MIN_TREND_SPAN_DAYS} days`, () => {
    expect(MIN_TREND_SPAN_DAYS).toBe(14);
    const short = entries(["2026-12-01", 5], ["2026-12-05", 9], ["2026-12-14", 20]);
    expect(openPositionTrend(short, "2026-12-14")).toEqual({ kind: "not-enough-data" });
    expect(openPositionTrend(entries(["2026-12-01", 5], ["2026-12-05", 9], ["2026-12-15", 20]), "2026-12-15")).toMatchObject({ kind: "growing" });
  });

  it(`is not enough data when the latest observation is more than ${TREND_MAX_AGE_DAYS} days old`, () => {
    const old = entries(["2026-08-01", 5], ["2026-08-20", 6], ["2026-09-10", 7]);
    expect(openPositionTrend(old, "2026-10-10")).toMatchObject({ kind: "growing" });
    expect(openPositionTrend(old, "2026-10-11")).toEqual({ kind: "not-enough-data" });
  });

  it("is growing against the observation four weeks back", () => {
    const history = entries(["2026-10-01", 3], ["2026-11-14", 7], ["2026-11-25", 9], ["2026-12-12", 12]);
    expect(openPositionTrend(history, "2026-12-12")).toEqual({ kind: "growing", open: 12, earlier: 7, daysEarlier: 28 });
  });

  it("is shrinking when the count fell by more than a tenth", () => {
    const history = entries(["2026-11-14", 20], ["2026-11-30", 18], ["2026-12-12", 17]);
    expect(openPositionTrend(history, "2026-12-12")).toEqual({ kind: "shrinking", open: 17, earlier: 20, daysEarlier: 28 });
  });

  it("is stable within one position or a tenth of the earlier count", () => {
    expect(openPositionTrend(entries(["2026-11-14", 3], ["2026-11-30", 4], ["2026-12-12", 4]), "2026-12-12")).toMatchObject({ kind: "stable" });
    expect(openPositionTrend(entries(["2026-11-14", 50], ["2026-11-30", 52], ["2026-12-12", 55]), "2026-12-12")).toMatchObject({ kind: "stable" });
    expect(openPositionTrend(entries(["2026-11-14", 50], ["2026-11-30", 52], ["2026-12-12", 56]), "2026-12-12")).toMatchObject({ kind: "growing" });
  });

  it("compares with the first observation when none is four weeks old, and does not depend on the order of the entries", () => {
    const history = entries(["2026-12-12", 9], ["2026-11-25", 6], ["2026-11-20", 5]);
    expect(openPositionTrend(history, "2026-12-12")).toEqual({ kind: "growing", open: 9, earlier: 5, daysEarlier: 22 });
  });
});

describe("openPositionStoreOn", () => {
  const north = "name:northwindrobotics";
  const globex = "name:globexlabs";

  it("holds one count per company and day: a second run on the same day replaces the first", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await store.record([{ company: north, open: 4 }, { company: globex, open: 1 }], "2026-12-01");
    await store.record([{ company: north, open: 6 }], "2026-12-01");
    await store.record([{ company: north, open: 7 }], "2026-12-08");
    expect(await store.entries(north)).toEqual([{ day: "2026-12-01", open: 6 }, { day: "2026-12-08", open: 7 }]);
    expect(await store.entries(globex)).toEqual([{ day: "2026-12-01", open: 1 }]);
    expect(await store.entries("name:unknown")).toEqual([]);
  });

  it("drops entries older than 24 months from every company, and a company left without entries", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await store.record([{ company: north, open: 4 }, { company: globex, open: 1 }], "2024-01-10");
    await store.record([{ company: north, open: 5 }], "2025-06-01");
    await store.record([{ company: north, open: 8 }], "2026-12-12");
    expect(await store.entries(north)).toEqual([{ day: "2025-06-01", open: 5 }, { day: "2026-12-12", open: 8 }]);
    expect(await store.dataset()).toEqual({ schemaVersion: 1, companies: [{ company: north, entries: [{ day: "2025-06-01", open: 5 }, { day: "2026-12-12", open: 8 }] }] });
  });

  it("records a company that has a character the id must encode", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await store.record([{ company: "board:a/b:c d", open: 2 }], "2026-12-01");
    expect(await store.dataset()).toEqual({ schemaVersion: 1, companies: [{ company: "board:a/b:c d", entries: [{ day: "2026-12-01", open: 2 }] }] });
  });

  it("reports an unreadable stored history, leaves it and still records the others", async () => {
    const documents = memoryDocumentStore();
    await documents.put(encodeURIComponent(globex), { nonsense: true });
    const store = openPositionStoreOn(documents);
    await expect(store.record([{ company: north, open: 3 }], "2026-12-01")).rejects.toMatchObject({ code: "INVALID_HISTORY", message: expect.stringContaining(globex) });
    expect(await store.entries(north)).toEqual([{ day: "2026-12-01", open: 3 }]);
    expect(await documents.get(encodeURIComponent(globex))).toEqual({ nonsense: true });
  });

  it("names only the companies whose history cannot be read, and records every other", async () => {
    const documents = memoryDocumentStore();
    await documents.put(encodeURIComponent(globex), { nonsense: true });
    await documents.put(encodeURIComponent("name:initech"), { schemaVersion: 1, entries: [{ day: "2026-11-01", open: 2 }] });
    const store = openPositionStoreOn(documents);
    const failure = await store.record([{ company: north, open: 3 }, { company: "name:initech", open: 0 }], "2026-12-01").catch((error: Error) => error);
    expect(failure).toMatchObject({ code: "INVALID_HISTORY", message: expect.stringContaining(globex) });
    expect((failure as Error).message).not.toContain(north);
    expect((failure as Error).message).not.toContain("initech");
    expect(await store.entries("name:initech")).toEqual([{ day: "2026-11-01", open: 2 }, { day: "2026-12-01", open: 0 }]);
  });

  it("refuses a count that is no whole number and a day that is no day", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await expect(store.record([{ company: north, open: -1 }], "2026-12-01")).rejects.toMatchObject({ code: "INVALID_HISTORY" });
    await expect(store.record([{ company: north, open: 1.5 }], "2026-12-01")).rejects.toMatchObject({ code: "INVALID_HISTORY" });
    await expect(store.record([{ company: north, open: 1 }], "yesterday")).rejects.toMatchObject({ code: "INVALID_HISTORY" });
    expect(await store.dataset()).toEqual({ schemaVersion: 1, companies: [] });
  });

  it("replaces the whole history with a dataset, and refuses an invalid one without a change", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await store.record([{ company: north, open: 4 }], "2026-12-01");
    await store.replaceDataset({ schemaVersion: 1, companies: [{ company: globex, entries: [{ day: "2026-11-01", open: 2 }] }] });
    expect((await store.dataset()).companies.map(({ company }) => company)).toEqual([globex]);
    await expect(store.replaceDataset({ schemaVersion: 1, companies: [{ company: north, entries: [{ day: "x", open: 1 }] }] })).rejects.toMatchObject({ code: "INVALID_HISTORY" });
    expect((await store.dataset()).companies.map(({ company }) => company)).toEqual([globex]);
  });
});

describe("parseOpenPositionDataset", () => {
  const valid = { schemaVersion: 1, companies: [{ company: "name:globexlabs", entries: [{ day: "2026-12-05", open: 3 }, { day: "2026-12-01", open: 2 }] }] };

  it("reads a dataset and sorts the entries by day", () => {
    expect(parseOpenPositionDataset(valid).companies[0]?.entries.map(({ day }) => day)).toEqual(["2026-12-01", "2026-12-05"]);
  });

  it("names the field at fault", () => {
    const withEntry = (entry: unknown) => ({ ...valid, companies: [{ company: "name:globexlabs", entries: [entry] }] });
    const cases: [unknown, string][] = [
      [[], "history"],
      [{ ...valid, schemaVersion: 2 }, "update the app"],
      [{ ...valid, apiKey: "x" }, "unknown field"],
      [{ ...valid, companies: {} }, "history.companies"],
      [withEntry({ day: "2026-13-01", open: 1 }), "history.companies[0].entries[0].day"],
      [withEntry({ day: "2026-12-01", open: -2 }), "open"],
      [withEntry({ day: "2026-12-01", open: 1, key: "x" }), "unknown field"],
      [{ ...valid, companies: [valid.companies[0], valid.companies[0]] }, "a second history"],
      [{ ...valid, companies: [{ company: "name:a", entries: [{ day: "2026-12-01", open: 1 }, { day: "2026-12-01", open: 2 }] }] }, "a second entry"],
    ];
    for (const [value, where] of cases) {
      expect(() => parseOpenPositionDataset(value)).toThrowError(expect.objectContaining({ code: "INVALID_HISTORY", message: expect.stringContaining(where) }));
    }
  });
});
