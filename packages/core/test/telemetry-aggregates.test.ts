import { describe, expect, it } from "vitest";
import { callQuality, costByMonthAndTask, qualityByTaskAndProvider, type AiCallRecord } from "@job-radar/core";

/** Invented data only. */
const call = (fields: Partial<AiCallRecord> = {}): AiCallRecord => ({
  timestamp: "2026-11-10T08:00:00.000Z",
  provider: "anthropic",
  operation: "structured",
  model: "model-a",
  task: "reranking",
  latencyMs: 100,
  usage: { inputTokens: 100, outputTokens: 10 },
  cost: { status: "estimated", usd: 0.5 },
  priceTableVersion: "test",
  schemaFailures: 0,
  retries: 0,
  cacheHit: false,
  ...fields,
});

/** A call whose caller named no task. */
const untasked = (fields: Partial<AiCallRecord> = {}): AiCallRecord => {
  const { task: _task, ...rest } = call(fields);
  return rest;
};

const hit = (fields: Partial<AiCallRecord> = {}): AiCallRecord => call({ latencyMs: 0, cost: { status: "estimated", usd: 0 }, cacheHit: true, ...fields });

describe("costByMonthAndTask", () => {
  it("adds up the estimated cost per UTC month and task, months first, then tasks in registry order, calls without a task last", () => {
    const rows = costByMonthAndTask([
      call({ timestamp: "2026-12-01T00:00:00.000Z", task: "explanation", cost: { status: "estimated", usd: 0.25 } }),
      call({ timestamp: "2026-11-30T23:59:59.999Z", task: "reranking", cost: { status: "estimated", usd: 0.5 } }),
      call({ timestamp: "2026-11-15T10:00:00.000Z", task: "reranking", cost: { status: "estimated", usd: 1.5 } }),
      call({ timestamp: "2026-11-20T10:00:00.000Z", task: "cv-extraction", cost: { status: "estimated", usd: 0.125 } }),
      untasked({ timestamp: "2026-11-21T10:00:00.000Z", cost: { status: "estimated", usd: 0.0625 } }),
    ]);
    expect(rows).toEqual([
      { month: "2026-11", task: "cv-extraction", calls: 1, estimatedUsd: 0.125, unknownCostCalls: 0 },
      { month: "2026-11", task: "reranking", calls: 2, estimatedUsd: 2, unknownCostCalls: 0 },
      { month: "2026-11", task: undefined, calls: 1, estimatedUsd: 0.0625, unknownCostCalls: 0 },
      { month: "2026-12", task: "explanation", calls: 1, estimatedUsd: 0.25, unknownCostCalls: 0 },
    ]);
  });

  it("counts a call with an unknown cost apart instead of as zero, and a cache hit as a call that costs nothing", () => {
    const rows = costByMonthAndTask([
      call({ cost: { status: "estimated", usd: 0.5 } }),
      call({ cost: { status: "unknown" } }),
      call({ cost: { status: "unknown" } }),
      hit(),
    ]);
    expect(rows).toEqual([{ month: "2026-11", task: "reranking", calls: 4, estimatedUsd: 0.5, unknownCostCalls: 2 }]);
  });

  it("puts a record whose time is no ISO 8601 text under the month `unknown`", () => {
    expect(costByMonthAndTask([call({ timestamp: "yesterday" })])).toMatchObject([{ month: "unknown", calls: 1 }]);
  });

  it("returns no rows for no records", () => {
    expect(costByMonthAndTask([])).toEqual([]);
  });

  it("does not change the records it is given", () => {
    const records = [call({ timestamp: "2026-12-01T00:00:00.000Z" }), call()];
    const before = structuredClone(records);
    costByMonthAndTask(records);
    expect(records).toEqual(before);
  });
});

describe("callQuality", () => {
  it("is the median and the 95th percentile (nearest rank) of the latency of the calls that were sent", () => {
    // 4 values: median is the mean of 200 and 300, rank ceil(0.95 * 4) = 4 is 400.
    expect(callQuality([400, 100, 300, 200].map((latencyMs) => call({ latencyMs })))).toMatchObject({ latencyMedianMs: 250, latencyP95Ms: 400 });
    // 5 values: the middle one, rank ceil(4.75) = 5.
    expect(callQuality([10, 20, 30, 40, 1000].map((latencyMs) => call({ latencyMs })))).toMatchObject({ latencyMedianMs: 30, latencyP95Ms: 1000 });
    // 20 values 1..20: the median is 10.5, rank ceil(19) = 19 is 19, not the slowest call.
    const twenty = Array.from({ length: 20 }, (_, index) => call({ latencyMs: index + 1 }));
    expect(callQuality(twenty)).toMatchObject({ latencyMedianMs: 10.5, latencyP95Ms: 19 });
    expect(callQuality([call({ latencyMs: 70 })])).toMatchObject({ latencyMedianMs: 70, latencyP95Ms: 70 });
  });

  it("leaves cache hits out of the latency and the error rate, and gives their share of all calls", () => {
    const quality = callQuality([call({ latencyMs: 100 }), call({ latencyMs: 300 }), hit(), hit(), call({ latencyMs: 200, failure: "RATE_LIMITED" })]);
    expect(quality).toMatchObject({ calls: 5, sentCalls: 3, cacheHits: 2, cacheHitShare: 0.4, latencyMedianMs: 200, latencyP95Ms: 300 });
  });

  it("counts a failed call, and a call with a schema failure that was repaired, as an error, once each", () => {
    const quality = callQuality([
      call(),
      call(),
      call({ failure: "RATE_LIMITED" }),
      call({ schemaFailures: 1 }),
      // Failed after a schema failure: one call, one error.
      call({ schemaFailures: 2, retries: 1, failure: "UNEXPECTED_RESPONSE" }),
      hit(),
    ]);
    expect(quality).toMatchObject({ calls: 6, sentCalls: 5, failedCalls: 2, schemaFailureCalls: 2, errorCalls: 3, errorRate: 0.6 });
  });

  it("has no rates and no latency when nothing was sent, and zero counts for no records", () => {
    expect(callQuality([hit(), hit()])).toEqual({ calls: 2, sentCalls: 0, cacheHits: 2, cacheHitShare: 1, failedCalls: 0, schemaFailureCalls: 0, errorCalls: 0 });
    expect(callQuality([])).toEqual({ calls: 0, sentCalls: 0, cacheHits: 0, failedCalls: 0, schemaFailureCalls: 0, errorCalls: 0 });
  });
});

describe("qualityByTaskAndProvider", () => {
  it("groups by task and provider, tasks in registry order, calls without a task last, providers by name", () => {
    const rows = qualityByTaskAndProvider([
      call({ task: "reranking", provider: "gemini", latencyMs: 50 }),
      call({ task: "reranking", provider: "anthropic", latencyMs: 100 }),
      call({ task: "reranking", provider: "anthropic", latencyMs: 300, failure: "RATE_LIMITED" }),
      call({ task: "cv-extraction", provider: "anthropic", latencyMs: 900 }),
      untasked({ provider: "ollama", latencyMs: 5 }),
    ]);
    expect(rows.map(({ task, provider, calls }) => [task, provider, calls])).toEqual([
      ["cv-extraction", "anthropic", 1],
      ["reranking", "anthropic", 2],
      ["reranking", "gemini", 1],
      [undefined, "ollama", 1],
    ]);
    expect(rows[1]).toMatchObject({ errorRate: 0.5, failedCalls: 1, latencyMedianMs: 200, latencyP95Ms: 300 });
  });

  it("returns no rows for no records", () => {
    expect(qualityByTaskAndProvider([])).toEqual([]);
  });
});
