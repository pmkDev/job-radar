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
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";

export type AiOperation = "structured" | "embeddings" | "webSearch";

/**
 * What is reported about one call. Deliberately only numbers and names: never the prompt, the answer, a document
 * or a key, and no error message (which could quote any of them).
 */
export interface AiCallRecord {
  provider: string;
  operation: AiOperation;
  model: string;
  latencyMs: number;
  /** Summed over all requests of the call; absent when the provider reported none. */
  usage?: AiUsage;
  /** Answers that were not JSON or did not follow the schema (structured calls only). */
  schemaFailures: number;
  /** Requests sent again after the first one (the repair attempt of a structured call). */
  retries: number;
  /** Set when the call failed: the error's code, or `UNEXPECTED_RESPONSE` for anything that is not a `JobRadarError`. */
  failure?: JobRadarErrorCode;
}

/** Receives one record per call. A sink that throws never breaks the call. */
export interface AiTelemetrySink {
  record(call: AiCallRecord): void;
}

/** The default sink: does nothing. */
export const noopTelemetrySink: AiTelemetrySink = { record: () => undefined };

interface CallStats {
  usage: AiUsage | undefined;
  schemaFailures: number;
  requests: number;
}

export interface InstrumentOptions {
  /** Milliseconds from any fixed origin; replace in tests. Defaults to `performance.now`. */
  now?: () => number;
}

function addUsage(total: AiUsage | undefined, more: AiUsage | undefined): AiUsage | undefined {
  if (!more) return total;
  return { inputTokens: (total?.inputTokens ?? 0) + more.inputTokens, outputTokens: (total?.outputTokens ?? 0) + more.outputTokens };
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

  function report(call: AiCallRecord): void {
    try {
      sink.record(call);
    } catch {
      // Telemetry must never break a call.
    }
  }

  async function measure<T>(
    operation: AiOperation,
    model: string,
    run: (stats: CallStats) => Promise<T>,
  ): Promise<T> {
    const stats: CallStats = { usage: undefined, schemaFailures: 0, requests: 0 };
    const started = now();
    let failure: JobRadarErrorCode | undefined;
    try {
      return await run(stats);
    } catch (error) {
      failure = failureCode(error);
      throw error;
    } finally {
      report({
        provider: provider.id,
        operation,
        model,
        latencyMs: Math.max(0, now() - started),
        ...(stats.usage ? { usage: stats.usage } : {}),
        schemaFailures: stats.schemaFailures,
        retries: Math.max(0, stats.requests - 1),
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
        return result;
      });
  }
  if (searchWeb) {
    wrapped.searchWeb = (request: WebSearchRequest): Promise<WebSearchResult> =>
      measure("webSearch", request.model, async (stats) => {
        stats.requests = 1;
        const result = await searchWeb.call(provider, request);
        stats.usage = result.usage;
        return result;
      });
  }
  return wrapped;
}
