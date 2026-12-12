import { JobRadarError, parseTelemetryDataset, type AiCallRecord } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { applicationStoreDeclaration } from "../src/indexeddb-applications.js";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { openPositionStoreDeclaration } from "../src/indexeddb-open-positions.js";
import { rerankCacheDeclaration } from "../src/indexeddb-rerank-cache.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";
import { indexedDbProfileStore, labelStoreDeclaration, profileStoreDeclaration, indexedDbTelemetryStore, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { telemetryStoreDeclaration } from "../src/indexeddb-telemetry.js";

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

describe("indexedDbTelemetryStore", () => {
  it("holds nothing in a new browser", async () => {
    const store = indexedDbTelemetryStore(new IDBFactory());
    await expect(store.list()).resolves.toEqual([]);
    await expect(store.count()).resolves.toBe(0);
  });

  it("saves records and keeps them for a store opened later on the same database, as after a reload", async () => {
    const factory = new IDBFactory();
    await indexedDbTelemetryStore(factory).save(record());

    await expect(indexedDbTelemetryStore(factory).list()).resolves.toEqual([record()]);
  });

  it("lists oldest first and counts, also for records of the same millisecond", async () => {
    const store = indexedDbTelemetryStore(new IDBFactory());
    await store.save(record({ timestamp: "2026-12-12T09:00:00.000Z", model: "c" }));
    await store.save(record({ timestamp: "2026-12-12T08:00:00.000Z", model: "a" }));
    await store.save(record({ timestamp: "2026-12-12T08:00:00.000Z", model: "b" }));

    expect((await store.list()).map(({ model }) => model).sort()).toEqual(["a", "b", "c"]);
    expect((await store.list()).map(({ timestamp }) => timestamp)).toEqual(["2026-12-12T08:00:00.000Z", "2026-12-12T08:00:00.000Z", "2026-12-12T09:00:00.000Z"]);
    await expect(store.count()).resolves.toBe(3);
  });

  it("lists and counts by time range, from included and to excluded", async () => {
    const store = indexedDbTelemetryStore(new IDBFactory());
    for (const timestamp of ["2026-11-30T23:59:59.999Z", "2026-12-01T00:00:00.000Z", "2026-12-15T12:00:00.000Z", "2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00.000Z"]) {
      await store.save(record({ timestamp }));
    }
    const december = { from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" };

    expect((await store.list(december)).map(({ timestamp }) => timestamp)).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-15T12:00:00.000Z", "2026-12-31T23:59:59.999Z"]);
    await expect(store.count(december)).resolves.toBe(3);
    await expect(store.count({ from: "2026-12-31T00:00:00Z" })).resolves.toBe(2);
    await expect(store.count({ to: "2026-12-01T00:00:00Z" })).resolves.toBe(1);
    await expect(store.count({ from: "2030-01-01T00:00:00Z" })).resolves.toBe(0);
  });

  it("keeps a failed and an unknown-cost record as they are", async () => {
    const store = indexedDbTelemetryStore(new IDBFactory());
    const failed = record({ failure: "RATE_LIMITED", cost: { status: "unknown" }, retries: 1, schemaFailures: 1 });
    await store.save(failed);

    await expect(store.list()).resolves.toEqual([failed]);
  });

  it("writes only the known fields of a record, so no content reaches the database", async () => {
    const factory = new IDBFactory();
    const store = indexedDbTelemetryStore(factory);
    await store.save({ ...record(), prompt: "Write my cover letter", answer: "Dear team", apiKey: "placeholder-key" } as AiCallRecord);

    const { transaction, store: objects } = await userDataDatabase(factory).transaction(telemetryStoreDeclaration.name, "readonly");
    const request = objects.getAll();
    await new Promise((resolve) => (transaction.oncomplete = resolve));
    expect(JSON.stringify(request.result)).not.toMatch(/cover letter|Dear team|placeholder-key/);
    expect(request.result).toEqual([record()]);
  });

  it("refuses a record that is incomplete", async () => {
    await expect(indexedDbTelemetryStore(new IDBFactory()).save({ provider: "fake" } as AiCallRecord)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("refuses a range that is no time", async () => {
    await expect(indexedDbTelemetryStore(new IDBFactory()).list({ to: "soon" })).rejects.toBeInstanceOf(JobRadarError);
  });

  it("replaces all records with a dataset in one step and reads it back equal", async () => {
    const source = indexedDbTelemetryStore(new IDBFactory());
    await source.save(record({ timestamp: "2026-12-10T08:00:00.000Z" }));
    await source.save(record({ timestamp: "2026-12-11T08:00:00.000Z", cacheHit: true, cost: { status: "estimated", usd: 0 } }));
    const target = indexedDbTelemetryStore(new IDBFactory());
    await target.save(record({ model: "to be replaced" }));

    await target.replaceDataset(parseTelemetryDataset(JSON.parse(JSON.stringify(await source.dataset()))));

    expect(await target.list()).toEqual(await source.list());
    expect((await target.dataset()).schemaVersion).toBe(1);
  });

  it("keeps its records when a dataset is invalid", async () => {
    const store = indexedDbTelemetryStore(new IDBFactory());
    await store.save(record());

    await expect(store.replaceDataset({ schemaVersion: 1, records: [record(), { provider: "fake" }] } as never)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.list()).resolves.toEqual([record()]);
  });

  it("leaves out a stored value that is no record instead of failing the list", async () => {
    const factory = new IDBFactory();
    const store = indexedDbTelemetryStore(factory);
    await store.save(record());
    const { transaction, store: objects } = await userDataDatabase(factory).transaction(telemetryStoreDeclaration.name, "readwrite");
    objects.put({ note: "written by something else" }, "2026-12-12T08:00:00.000Z#foreign");
    await new Promise((resolve) => (transaction.oncomplete = resolve));

    await expect(store.list()).resolves.toEqual([record()]);
  });

  it("does not disturb the profile in the same database", async () => {
    const factory = new IDBFactory();
    await indexedDbTelemetryStore(factory).save(record());

    await expect(indexedDbProfileStore(factory).load()).resolves.toBeUndefined();
    await expect(indexedDbTelemetryStore(factory).count()).resolves.toBe(1);
  });

  it("is added to a database that already holds the older stores, without losing them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration, openPositionStoreDeclaration, applicationStoreDeclaration], factory);
    await documentStoreIn(old, "labels").put("kept", { note: "from version 6" });

    await indexedDbTelemetryStore(factory).save(record());

    await expect(documentStoreIn(userDataDatabase(factory), "labels").get("kept")).resolves.toEqual({ note: "from version 6" });
    await expect(indexedDbTelemetryStore(factory).count()).resolves.toBe(1);
  });
});
