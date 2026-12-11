import { JobRadarError } from "./errors.js";
import type {
  AiCapabilities,
  AiProvider,
  EmbeddingRequest,
  EmbeddingResult,
  StructuredAnswer,
  StructuredRequest,
  WebSearchRequest,
  WebSearchResult,
} from "./ai-provider.js";

export interface FakeAiScript {
  /** Defaults to everything. */
  capabilities?: AiCapabilities;
  /** Answers to structured requests, in order: the raw text the model would return, or text with usage. */
  structured?: readonly (string | StructuredAnswer)[];
  embeddings?: readonly EmbeddingResult[];
  searches?: readonly WebSearchResult[];
}

export interface FakeAiProvider {
  readonly provider: AiProvider;
  /** Every request that reached the provider, in order. */
  readonly requests: readonly (StructuredRequest | EmbeddingRequest | WebSearchRequest)[];
}

const EVERYTHING: AiCapabilities = { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true };

/**
 * A provider that answers from a script, for tests: no network, no state outside the returned object.
 * Each operation takes the next scripted answer; an exhausted script fails with `UNEXPECTED_RESPONSE`.
 */
export function fakeAiProvider(script: FakeAiScript = {}): FakeAiProvider {
  const requests: (StructuredRequest | EmbeddingRequest | WebSearchRequest)[] = [];
  const queues = { structured: [...(script.structured ?? [])], embeddings: [...(script.embeddings ?? [])], searches: [...(script.searches ?? [])] };

  function next<T>(queue: T[], what: string): T {
    const answer = queue.shift();
    if (answer === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", `The fake AI provider has no scripted ${what} left`);
    return answer;
  }

  const provider: AiProvider = {
    id: "fake",
    capabilities: script.capabilities ?? EVERYTHING,
    async generateStructured(request): Promise<StructuredAnswer> {
      requests.push(request);
      const answer = next(queues.structured, "structured answer");
      return typeof answer === "string" ? { text: answer } : answer;
    },
    async embed(request) {
      requests.push(request);
      return next(queues.embeddings, "embedding result");
    },
    async searchWeb(request) {
      requests.push(request);
      return next(queues.searches, "search result");
    },
  };
  return { provider, requests };
}
