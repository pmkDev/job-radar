import type { AiCallRecord } from "./ai-telemetry.js";
import { AI_TASK_IDS, type AiTaskId } from "./ai-tasks.js";

/**
 * Aggregates over call records, as pure functions: what the telemetry view shows. They read records and nothing else (no
 * clock, no store), so a number can be checked by hand. Every cost is an estimate from the price table of the record.
 */

/** The estimated cost of the calls of one task in one month. */
export interface MonthlyTaskCost {
  /** `YYYY-MM` of the start time in UTC; `unknown` for a record whose time is no ISO 8601 text. */
  month: string;
  /** Undefined for calls whose caller named no task. */
  task: AiTaskId | undefined;
  /** All calls, cache hits and calls with an unknown cost included. */
  calls: number;
  /** The sum of the estimated costs; a cache hit adds 0. Calls with an unknown cost are not in it. */
  estimatedUsd: number;
  /** Calls whose cost is unknown, so that `estimatedUsd` is a lower bound when this is above 0. */
  unknownCostCalls: number;
}

/** How the calls of a group went. */
export interface CallQuality {
  /** All records, cache hits included. */
  calls: number;
  /** The calls that went to a provider: all but the cache hits. */
  sentCalls: number;
  cacheHits: number;
  /** `cacheHits / calls`; absent for no records. */
  cacheHitShare?: number;
  /** Calls that ended with a typed error (`failure` is set). */
  failedCalls: number;
  /** Calls with at least one answer that was not JSON or did not follow the schema, whether or not the repair attempt worked. */
  schemaFailureCalls: number;
  /** Calls that failed or had a schema failure; a call counts once. */
  errorCalls: number;
  /** `errorCalls / sentCalls`; absent when nothing was sent. */
  errorRate?: number;
  /** The median latency of the sent calls in milliseconds (the mean of the two middle values for an even count); absent when nothing was sent. */
  latencyMedianMs?: number;
  /** The 95th percentile of the latency of the sent calls (nearest rank: the value at rank `ceil(0.95 * n)`); absent when nothing was sent. */
  latencyP95Ms?: number;
}

/** The quality of the calls of one task with one provider. */
export interface TaskProviderQuality extends CallQuality {
  task: AiTaskId | undefined;
  provider: string;
}

function monthOf(timestamp: string): string {
  return /^\d{4}-\d{2}(?![\d])/.test(timestamp) ? timestamp.slice(0, 7) : "unknown";
}

/** Tasks in the order of the registry, calls without a task last. */
function taskRank(task: AiTaskId | undefined): number {
  return task === undefined ? AI_TASK_IDS.length : AI_TASK_IDS.indexOf(task);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Estimated cost per month and task, months in ascending order and then tasks in the order of the registry. */
export function costByMonthAndTask(records: readonly AiCallRecord[]): MonthlyTaskCost[] {
  const rows = new Map<string, MonthlyTaskCost>();
  for (const record of records) {
    const month = monthOf(record.timestamp);
    const key = `${month}\u0000${record.task ?? ""}`;
    let row = rows.get(key);
    if (!row) {
      row = { month, task: record.task, calls: 0, estimatedUsd: 0, unknownCostCalls: 0 };
      rows.set(key, row);
    }
    row.calls += 1;
    if (record.cost.status === "estimated") row.estimatedUsd += record.cost.usd;
    else row.unknownCostCalls += 1;
  }
  return [...rows.values()].sort((a, b) => compareText(a.month, b.month) || taskRank(a.task) - taskRank(b.task));
}

function median(sorted: readonly number[]): number {
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

function nearestRank(sorted: readonly number[], share: number): number {
  return sorted[Math.max(1, Math.ceil(share * sorted.length)) - 1] as number;
}

/** Error rate, latency and cache hit share of a set of records. Cache hits have no latency and no error, so they stay out of both. */
export function callQuality(records: readonly AiCallRecord[]): CallQuality {
  const latencies: number[] = [];
  let cacheHits = 0;
  let failedCalls = 0;
  let schemaFailureCalls = 0;
  let errorCalls = 0;
  for (const record of records) {
    if (record.cacheHit) {
      cacheHits += 1;
      continue;
    }
    latencies.push(record.latencyMs);
    const failed = record.failure !== undefined;
    const schemaFailed = record.schemaFailures > 0;
    if (failed) failedCalls += 1;
    if (schemaFailed) schemaFailureCalls += 1;
    if (failed || schemaFailed) errorCalls += 1;
  }
  const sentCalls = latencies.length;
  latencies.sort((a, b) => a - b);
  return {
    calls: records.length,
    sentCalls,
    cacheHits,
    ...(records.length === 0 ? {} : { cacheHitShare: cacheHits / records.length }),
    failedCalls,
    schemaFailureCalls,
    errorCalls,
    ...(sentCalls === 0 ? {} : { errorRate: errorCalls / sentCalls, latencyMedianMs: median(latencies), latencyP95Ms: nearestRank(latencies, 0.95) }),
  };
}

/** The quality per task and provider: tasks in the order of the registry (calls without a task last), providers by name. */
export function qualityByTaskAndProvider(records: readonly AiCallRecord[]): TaskProviderQuality[] {
  const groups = new Map<string, { task: AiTaskId | undefined; provider: string; records: AiCallRecord[] }>();
  for (const record of records) {
    const key = `${record.task ?? ""}\u0000${record.provider}`;
    const group = groups.get(key) ?? { task: record.task, provider: record.provider, records: [] };
    group.records.push(record);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => taskRank(a.task) - taskRank(b.task) || compareText(a.provider, b.provider))
    .map(({ task, provider, records: grouped }) => ({ task, provider, ...callQuality(grouped) }));
}
