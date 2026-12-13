import {
  generateStructuredObserved,
  type AiProvider,
  type AiUsage,
  type EmbeddingRequest,
  type EmbeddingResult,
  type StructuredAnswer,
  type StructuredRequest,
  type WebSearchRequest,
  type WebSearchResult,
} from "./ai-provider.js";
import { AI_PRICE_TABLE_VERSION, costOfTokens, webSearchUsdPerSearch } from "./ai-prices.js";
import type { AiTaskId } from "./ai-tasks.js";
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";

export type AiOperation = "structured" | "embeddings" | "webSearch";

/**
 * The estimated cost of a call. `unknown` is not zero: the model has no price in the table, or the provider reported
 * no token usage, or its searches have no price. A call answered from a cache is `estimated` with `usd: 0`, because
 * nothing was sent. For a web search call the figure is the tokens plus the provider's charge per search that ran.
 */
export type AiCallCost = { status: "estimated"; usd: number } | { status: "unknown" };

/**
 * What is reported about one call, whether it went to a provider or was answered from a cache. Deliberately only
 * numbers, names and versions: never the prompt, the answer, a document or a key, and no error message (which could
 * quote any of them). A new field must be a name, a number, a flag or a version, never content; the privacy test of
 * the telemetry lists every allowed field.
 */
export interface AiCallRecord {
  /** When the call started, as an ISO 8601 UTC time. */
  timestamp: string;
  provider: string;
  operation: AiOperation;
  model: string;
  /** The registry task the call served, when the caller says so. */
  task?: AiTaskId;
  /** The version of the prompt, such as `reranking@1`, when the caller says so; never the prompt itself. */
  promptVersion?: string;
  /** 0 for a call answered from a cache. */
  latencyMs: number;
  /** Summed over all requests of the call; absent when the provider reported none and for a cache hit. */
  usage?: AiUsage;
  cost: AiCallCost;
  /** The version of the price table the cost was taken from (`AI_PRICE_TABLE_VERSION`). */
  priceTableVersion: string;
  /** Answers that were not JSON or did not follow the schema (structured calls only). */
  schemaFailures: number;
  /** Requests sent again after the first one (the repair attempt of a structured call). */
  retries: number;
  /** True when a cache answered and nothing was sent to the provider; the cost is then 0. */
  cacheHit: boolean;
  /** Set when the call failed: the error's code, or `UNEXPECTED_RESPONSE` for anything that is not a `JobRadarError`. */
  failure?: JobRadarErrorCode;
}

/** Receives one record per call. A sink that throws never breaks the call. */
export interface AiTelemetrySink {
  record(call: AiCallRecord): void;
}

/** The default sink: does nothing. */
export const noopTelemetrySink: AiTelemetrySink = { record: () => undefined };

/** Who is calling: the task and prompt version are written into every record of the instrumented provider. */
export interface AiCallContext {
  task?: AiTaskId;
  promptVersion?: string;
}

interface CallStats {
  usage: AiUsage | undefined;
  /** Sum of the priced attempts; undefined while no attempt with usage and a price was seen. */
  costUsd: number | undefined;
  /** True when an answer reported no usage or its model has no price: the sum would be partial, so the cost is unknown. */
  incomplete: boolean;
  schemaFailures: number;
  requests: number;
}

export interface InstrumentOptions extends AiCallContext {
  /** Milliseconds from any fixed origin; replace in tests. Defaults to `performance.now`. */
  now?: () => number;
  /** The current time as an ISO 8601 UTC string; replace in tests. Defaults to the system clock. */
  timestamp?: () => string;
}

function systemTimestamp(): string {
  return new Date().toISOString();
}

function reportSafely(sink: AiTelemetrySink, call: AiCallRecord): void {
  try {
    sink.record(call);
  } catch {
    // Telemetry must never break a call.
  }
}

function contextFields({ task, promptVersion }: AiCallContext): AiCallContext {
  return { ...(task === undefined ? {} : { task }), ...(promptVersion === undefined ? {} : { promptVersion }) };
}

export interface AiCacheHit extends AiCallContext {
  provider: string;
  operation: AiOperation;
  model: string;
}

/**
 * Records a call that a cache answered: no request was sent, so latency and retries are 0 and the cost is 0, not
 * unknown. Does nothing with the default sink; a sink that throws is ignored.
 */
export function reportAiCacheHit(sink: AiTelemetrySink, hit: AiCacheHit, options: Pick<InstrumentOptions, "timestamp"> = {}): void {
  if (sink === noopTelemetrySink) return;
  reportSafely(sink, {
    timestamp: (options.timestamp ?? systemTimestamp)(),
    provider: hit.provider,
    operation: hit.operation,
    model: hit.model,
    ...contextFields(hit),
    latencyMs: 0,
    cost: { status: "estimated", usd: 0 },
    priceTableVersion: AI_PRICE_TABLE_VERSION,
    schemaFailures: 0,
    retries: 0,
    cacheHit: true,
  });
}

function addUsage(total: AiUsage | undefined, more: AiUsage | undefined): AiUsage | undefined {
  if (!more) return total;
  return { inputTokens: (total?.inputTokens ?? 0) + more.inputTokens, outputTokens: (total?.outputTokens ?? 0) + more.outputTokens };
}

/** Adds the cost of one request to the call. Priced per request, because a long-prompt price applies to one request, not to the sum. */
function addCost(stats: CallStats, model: string, usage: AiUsage | undefined): void {
  const usd = usage ? costOfTokens(model, usage) : undefined;
  if (usd === undefined) stats.incomplete = true;
  else stats.costUsd = (stats.costUsd ?? 0) + usd;
}

/** Adds the charge per search to the call. An adapter that reports no count is charged for its tokens only; searches at a provider with no search price make the cost unknown. */
function addSearchCost(stats: CallStats, provider: string, searches: number | undefined): void {
  if (!searches) return;
  const perSearch = webSearchUsdPerSearch(provider);
  if (perSearch === undefined) stats.incomplete = true;
  else stats.costUsd = (stats.costUsd ?? 0) + searches * perSearch;
}

function failureCode(error: unknown): JobRadarErrorCode {
  return error instanceof JobRadarError ? error.code : "UNEXPECTED_RESPONSE";
}

/**
 * Wraps a provider so that every call is measured and reported to the sink. The wrapper has the same capabilities
 * and interface. With the default no-op sink it returns the provider itself, so nothing is added.
 *
 * A structured call is validated and repaired inside the wrapper, so one call is one record that includes its
 * repair attempt; the answer is handed on as the validated JSON, so callers see `repaired: false`.
 */
export function instrumentAiProvider(provider: AiProvider, sink: AiTelemetrySink = noopTelemetrySink, options: InstrumentOptions = {}): AiProvider {
  if (sink === noopTelemetrySink) return provider;
  const now = options.now ?? (() => performance.now());
  const timestamp = options.timestamp ?? systemTimestamp;
  const context = contextFields(options);

  async function measure<T>(
    operation: AiOperation,
    model: string,
    run: (stats: CallStats) => Promise<T>,
  ): Promise<T> {
    const stats: CallStats = { usage: undefined, costUsd: undefined, incomplete: false, schemaFailures: 0, requests: 0 };
    const started = now();
    const startedAt = timestamp();
    let failure: JobRadarErrorCode | undefined;
    try {
      return await run(stats);
    } catch (error) {
      failure = failureCode(error);
      throw error;
    } finally {
      reportSafely(sink, {
        timestamp: startedAt,
        provider: provider.id,
        operation,
        model,
        ...context,
        latencyMs: Math.max(0, now() - started),
        ...(stats.usage ? { usage: stats.usage } : {}),
        cost: stats.costUsd === undefined || stats.incomplete ? { status: "unknown" } : { status: "estimated", usd: stats.costUsd },
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        schemaFailures: stats.schemaFailures,
        retries: Math.max(0, stats.requests - 1),
        cacheHit: false,
        ...(failure ? { failure } : {}),
      });
    }
  }

  const wrapped: {
    -readonly [K in keyof AiProvider]: AiProvider[K];
  } = { id: provider.id, capabilities: provider.capabilities };

  const { generateStructured, embed, searchWeb } = provider;
  if (generateStructured) {
    wrapped.generateStructured = (request: StructuredRequest): Promise<StructuredAnswer> =>
      measure("structured", request.model, async (stats) => {
        const counted: AiProvider = {
          id: provider.id,
          capabilities: provider.capabilities,
          async generateStructured(req) {
            stats.requests += 1;
            return generateStructured.call(provider, req);
          },
        };
        const result = await generateStructuredObserved(counted, request, (attempt) => {
          stats.usage = addUsage(stats.usage, attempt.answer.usage);
          addCost(stats, request.model, attempt.answer.usage);
          if (!attempt.valid) stats.schemaFailures += 1;
        });
        return { text: JSON.stringify(result.value), ...(stats.usage ? { usage: stats.usage } : {}) };
      });
  }
  if (embed) {
    wrapped.embed = (request: EmbeddingRequest): Promise<EmbeddingResult> =>
      measure("embeddings", request.model, async (stats) => {
        stats.requests = 1;
        const result = await embed.call(provider, request);
        stats.usage = result.usage;
        addCost(stats, request.model, result.usage);
        return result;
      });
  }
  if (searchWeb) {
    wrapped.searchWeb = (request: WebSearchRequest): Promise<WebSearchResult> =>
      measure("webSearch", request.model, async (stats) => {
        stats.requests = 1;
        const result = await searchWeb.call(provider, request);
        stats.usage = result.usage;
        addCost(stats, request.model, result.usage);
        addSearchCost(stats, provider.id, result.searches);
        return result;
      });
  }
  return wrapped;
}

const OPERATIONS: readonly AiOperation[] = ["structured", "embeddings", "webSearch"];

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Reads one parsed JSON value as a call record, or undefined when it is not one (a stray line, or the record of an
 * older shape). Checks the fields every consumer relies on and copies only the known ones, so nothing else that a
 * file might hold flows on.
 */
export function parseAiCallRecord(value: unknown): AiCallRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  const { timestamp, provider, operation, model, task, promptVersion, latencyMs, usage, cost, priceTableVersion, schemaFailures, retries, cacheHit, failure } = fields;
  if (typeof timestamp !== "string" || typeof provider !== "string" || typeof model !== "string" || typeof priceTableVersion !== "string") return undefined;
  if (!OPERATIONS.some((candidate) => candidate === operation)) return undefined;
  if (!isCount(latencyMs) || !isCount(schemaFailures) || !isCount(retries) || typeof cacheHit !== "boolean") return undefined;
  let parsedCost: AiCallCost;
  const costFields = typeof cost === "object" && cost !== null ? (cost as Record<string, unknown>) : undefined;
  if (costFields?.["status"] === "unknown") parsedCost = { status: "unknown" };
  else if (costFields?.["status"] === "estimated" && isCount(costFields["usd"])) parsedCost = { status: "estimated", usd: costFields["usd"] };
  else return undefined;
  let parsedUsage: AiUsage | undefined;
  if (usage !== undefined) {
    const usageFields = typeof usage === "object" && usage !== null ? (usage as Record<string, unknown>) : undefined;
    if (!usageFields || !isCount(usageFields["inputTokens"]) || !isCount(usageFields["outputTokens"])) return undefined;
    parsedUsage = { inputTokens: usageFields["inputTokens"], outputTokens: usageFields["outputTokens"] };
  }
  if ((task !== undefined && typeof task !== "string") || (promptVersion !== undefined && typeof promptVersion !== "string") || (failure !== undefined && typeof failure !== "string")) return undefined;
  return {
    timestamp,
    provider,
    operation: operation as AiOperation,
    model,
    ...(task === undefined ? {} : { task: task as AiTaskId }),
    ...(promptVersion === undefined ? {} : { promptVersion }),
    latencyMs,
    ...(parsedUsage ? { usage: parsedUsage } : {}),
    cost: parsedCost,
    priceTableVersion,
    schemaFailures,
    retries,
    cacheHit,
    ...(failure === undefined ? {} : { failure: failure as JobRadarErrorCode }),
  };
}

/** What a set of call records adds up to. */
export interface AiCallTotals {
  /** All records, cache hits included. */
  calls: number;
  /** Records answered from a cache (their cost is 0). */
  cacheHits: number;
  inputTokens: number;
  outputTokens: number;
  /** The sum of the estimated costs. Calls with an unknown cost are not in it; see `unknownCostCalls`. */
  estimatedUsd: number;
  /** Calls whose cost is unknown, so that `estimatedUsd` is a lower bound when this is above 0. */
  unknownCostCalls: number;
  failedCalls: number;
}

/** Adds up call records: the calls, tokens and estimated cost of a run. */
export function summarizeAiCalls(records: readonly AiCallRecord[]): AiCallTotals {
  const totals: AiCallTotals = { calls: records.length, cacheHits: 0, inputTokens: 0, outputTokens: 0, estimatedUsd: 0, unknownCostCalls: 0, failedCalls: 0 };
  for (const record of records) {
    if (record.cacheHit) totals.cacheHits += 1;
    if (record.failure !== undefined) totals.failedCalls += 1;
    totals.inputTokens += record.usage?.inputTokens ?? 0;
    totals.outputTokens += record.usage?.outputTokens ?? 0;
    if (record.cost.status === "estimated") totals.estimatedUsd += record.cost.usd;
    else totals.unknownCostCalls += 1;
  }
  return totals;
}
