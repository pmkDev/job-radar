import { describe, expect, it } from "vitest";
import {
  JobRadarError,
  memoryTelemetryStore,
  parseTelemetryDataset,
  TELEMETRY_SCHEMA_VERSION,
  telemetrySinkOn,
  type AiCallRecord,
  type TelemetryStore,
} from "@job-radar/core";

/** Invented data only. */
const record = (fields: Partial<AiCallRecord> = {}): AiCallRecord => ({
  timestamp: "2026-12-12T08:00:00.000Z",
  provider: "fake",
  operation: "structured",
  model: "fake-model",
  latencyMs: 40,
  cost: { status: "estimated", usd: 0.002 },
  priceTableVersion: "test",
  schemaFailures: 0,
  retries: 0,
  cacheHit: false,
  ...fields,
});

describe("memoryTelemetryStore", () => {
  it("saves records, lists them oldest first and counts them", async () => {
    const store = memoryTelemetryStore();
    await store.save(record({ timestamp: "2026-12-12T09:00:00.000Z", model: "later" }));
    await store.save(record({ timestamp: "2026-12-12T08:00:00.000Z", model: "earlier" }));

    expect((await store.list()).map(({ model }) => model)).toEqual(["earlier", "later"]);
    await expect(store.count()).resolves.toBe(2);
  });

  it("lists and counts by time range, from included and to excluded", async () => {
    const store = memoryTelemetryStore();
    for (const timestamp of ["2026-11-30T23:59:59.999Z", "2026-12-01T00:00:00.000Z", "2026-12-15T12:00:00.000Z", "2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00.000Z"]) {
      await store.save(record({ timestamp }));
    }
    const december = { from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" };

    expect((await store.list(december)).map(({ timestamp }) => timestamp)).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-15T12:00:00.000Z", "2026-12-31T23:59:59.999Z"]);
    await expect(store.count(december)).resolves.toBe(3);
    await expect(store.count({ from: "2026-12-31T00:00:00Z" })).resolves.toBe(2);
    await expect(store.count({ to: "2026-12-01T00:00:00Z" })).resolves.toBe(1);
  });

  it("refuses a range that is no time", async () => {
    await expect(memoryTelemetryStore().count({ from: "last week" })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("keeps only the known fields of a record", async () => {
    const store = memoryTelemetryStore();
    await store.save({ ...record(), prompt: "Write me a cover letter" } as AiCallRecord);

    expect(Object.keys((await store.list())[0] as object)).not.toContain("prompt");
  });

  it("refuses an incomplete record", async () => {
    await expect(memoryTelemetryStore().save({ provider: "fake" } as AiCallRecord)).rejects.toBeInstanceOf(JobRadarError);
  });

  it("round-trips through the dataset", async () => {
    const source = memoryTelemetryStore();
    await source.save(record({ task: "reranking", usage: { inputTokens: 10, outputTokens: 5 }, failure: "NETWORK" }));
    await source.save(record({ cacheHit: true, cost: { status: "estimated", usd: 0 }, timestamp: "2026-12-13T08:00:00.000Z" }));
    const target = memoryTelemetryStore();
    await target.save(record({ model: "to be replaced" }));

    await target.replaceDataset(parseTelemetryDataset(JSON.parse(JSON.stringify(await source.dataset()))));

    expect(await target.list()).toEqual(await source.list());
  });

  it("changes nothing when the dataset is invalid", async () => {
    const store = memoryTelemetryStore();
    await store.save(record());
    const bad = { schemaVersion: TELEMETRY_SCHEMA_VERSION, records: [record(), { provider: "fake" }] };

    await expect(store.replaceDataset(bad as never)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.count()).resolves.toBe(1);
  });
});

describe("parseTelemetryDataset", () => {
  const dataset = (records: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: TELEMETRY_SCHEMA_VERSION, records, ...extra });

  it("accepts an empty list and a valid one", () => {
    expect(parseTelemetryDataset(dataset([]))).toEqual({ schemaVersion: 1, records: [] });
    expect(parseTelemetryDataset(dataset([record()])).records).toEqual([record()]);
  });

  it.each([
    ["no object", "text"],
    ["a list", []],
    ["another version", { schemaVersion: 2, records: [] }],
    ["no records list", { schemaVersion: 1, records: {} }],
    ["an unknown section field", dataset([], { note: "x" })],
    ["a record with a content field", dataset([{ ...record(), prompt: "Hello" }])],
    ["a record with a key field", dataset([{ ...record(), apiKey: "placeholder-key" }])],
    ["an incomplete record", dataset([{ ...record(), latencyMs: -1 }])],
    ["a record that is no object", dataset([null])],
    ["a record time that is no time", dataset([record({ timestamp: "yesterday" })])],
  ])("rejects %s", (_name, value) => {
    expect(() => parseTelemetryDataset(value)).toThrowError(JobRadarError);
  });

  it("names the record at fault", () => {
    expect(() => parseTelemetryDataset(dataset([record(), { ...record(), prompt: "x" }]))).toThrowError(/records\[1\]/);
  });

  it("normalises times and sorts the records", () => {
    const parsed = parseTelemetryDataset(dataset([record({ timestamp: "2026-12-12T10:00:00+02:00", model: "b" }), record({ timestamp: "2026-12-12T07:00:00.000Z", model: "a" })]));
    expect(parsed.records.map(({ model, timestamp }) => [model, timestamp])).toEqual([
      ["a", "2026-12-12T07:00:00.000Z"],
      ["b", "2026-12-12T08:00:00.000Z"],
    ]);
  });
});

describe("telemetrySinkOn", () => {
  it("writes the records in the order of the calls and says when it is done", async () => {
    const store = memoryTelemetryStore();
    const { sink, settled } = telemetrySinkOn(store);
    sink.record(record({ model: "first", timestamp: "2026-12-12T08:00:00.000Z" }));
    sink.record(record({ model: "second", timestamp: "2026-12-12T08:00:00.000Z" }));
    await settled();

    expect((await store.list()).map(({ model }) => model)).toEqual(["first", "second"]);
  });

  it("reports a failed write, loses that record only and never throws", async () => {
    const saved: string[] = [];
    const failures: unknown[] = [];
    const store: TelemetryStore = {
      ...memoryTelemetryStore(),
      async save(call) {
        if (call.model === "broken") throw new JobRadarError("INVALID_CONFIG", "The browser database is blocked");
        saved.push(call.model);
      },
    };
    const { sink, settled } = telemetrySinkOn(store, (error) => {
      failures.push(error);
      throw new Error("a handler that fails too");
    });

    expect(() => sink.record(record({ model: "broken" }))).not.toThrow();
    sink.record(record({ model: "fine" }));
    await settled();

    expect(saved).toEqual(["fine"]);
    expect(failures).toHaveLength(1);
  });
});
