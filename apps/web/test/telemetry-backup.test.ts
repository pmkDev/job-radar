import { memoryTelemetryStore, type AiCallRecord } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { indexedDbTelemetryStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { markPosting, NO_MARKS } from "../src/marks.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);
const AI_KEY = "placeholder-ai-key";
const SOURCE_KEY = "placeholder-source-key";

/** Invented data only. */
const record = (fields: Partial<AiCallRecord> = {}): AiCallRecord => ({
  timestamp: "2026-12-12T08:00:00.000Z",
  provider: "fake",
  operation: "structured",
  model: "fake-model",
  task: "reranking",
  promptVersion: "reranking@1",
  latencyMs: 40,
  usage: { inputTokens: 120, outputTokens: 12 },
  cost: { status: "estimated", usd: 0.002 },
  priceTableVersion: "test",
  schemaFailures: 0,
  retries: 0,
  cacheHit: false,
  ...fields,
});

const browser = (telemetryStore: ReturnType<typeof memoryTelemetryStore>, storage = memoryStorage(), marks = memoryMarkStore()) => ({
  storage,
  marks,
  stores: webLocalDataStores({ storage, markStore: marks, telemetryStore }),
});
const file = (section: unknown, stores: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-12T12:00:00.000Z", stores: { ...stores, telemetry: section } });

describe("the telemetry in the backup", () => {
  it("is exported with the records, restored equal into an empty browser, and replaces the records that were there", async () => {
    const source = indexedDbTelemetryStore(new IDBFactory());
    await source.save(record({ timestamp: "2026-12-11T08:00:00.000Z", task: "explanation", failure: "RATE_LIMITED", cost: { status: "unknown" } }));
    await source.save(record({ cacheHit: true, cost: { status: "estimated", usd: 0 } }));
    const text = await exportLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), telemetryStore: source }), NOW);
    expect(JSON.parse(text).stores.telemetry.records).toHaveLength(2);

    const target = indexedDbTelemetryStore(new IDBFactory());
    await target.save(record({ model: "stale" }));
    const result = await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), telemetryStore: target }), text);

    expect(result.restored).toContain("telemetry");
    await expect(target.list()).resolves.toEqual(await source.list());
  });

  it("has no section while there are no records, and keeps the records when the file has none", async () => {
    const store = memoryTelemetryStore();
    const empty = await exportLocalData(browser(store).stores, NOW);
    expect(JSON.parse(empty).stores).not.toHaveProperty("telemetry");

    await store.save(record());
    await importLocalData(browser(store).stores, empty);
    await expect(store.count()).resolves.toBe(1);
  });

  it("carries no key, wherever the browser stored one, and no field beyond the record's", async () => {
    const storage = memoryStorage({ [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_FEED_API_KEY: SOURCE_KEY, [AI_KEY_VARS.anthropic]: AI_KEY }) });
    const store = memoryTelemetryStore();
    await store.save(record());
    const text = await exportLocalData(browser(store, storage).stores, NOW);

    for (const secret of [SOURCE_KEY, AI_KEY]) expect(text).not.toContain(secret);
    const [exported] = JSON.parse(text).stores.telemetry.records as Record<string, unknown>[];
    expect(Object.keys(exported ?? {}).sort()).toEqual(Object.keys(record()).sort());
  });

  it.each([
    ["a record with a prompt", { schemaVersion: 1, records: [{ ...record(), prompt: "Write my cover letter" }] }],
    ["an incomplete record", { schemaVersion: 1, records: [record(), { provider: "fake" }] }],
    ["a record with a negative latency", { schemaVersion: 1, records: [record({ latencyMs: -5 })] }],
    ["a newer telemetry format", { schemaVersion: 2, records: [] }],
    ["a section that is no object", ["records"]],
  ])("rejects %s before anything is replaced, in every store", async (_name, section) => {
    const store = memoryTelemetryStore();
    await store.save(record());
    const before = await store.dataset();
    const target = browser(store, memoryStorage(), memoryMarkStore());
    const incoming = markPosting(NO_MARKS, jobRow({ id: "fakeboard:a1", title: "Backend Engineer" }), "interesting", "2026-12-01");

    await expect(importLocalData(target.stores, file(section, { marks: incoming }))).rejects.toMatchObject({ code: "INVALID_CONFIG" });

    await expect(store.dataset()).resolves.toEqual(before);
    expect(target.marks.saved).toEqual(NO_MARKS);
  });

  it("restores the telemetry together with another store when the file is valid", async () => {
    const store = memoryTelemetryStore();
    const target = browser(store);
    const incoming = markPosting(NO_MARKS, jobRow({ id: "fakeboard:a1", title: "Backend Engineer" }), "interesting", "2026-12-01");

    const result = await importLocalData(target.stores, file({ schemaVersion: 1, records: [record()] }, { marks: incoming }));

    expect(result.restored).toEqual(expect.arrayContaining(["marks", "telemetry"]));
    expect(target.marks.saved).toEqual(incoming);
    await expect(store.list()).resolves.toEqual([record()]);
  });

  it("reports an unusable telemetry section by name", async () => {
    const target = browser(memoryTelemetryStore());
    await expect(importLocalData(target.stores, file({ schemaVersion: 1, records: [{ provider: "fake" }] }))).rejects.toThrow(/"telemetry".*records\[0\]/);
  });
});
