import type {
  AiCapabilities,
  AiProvider,
  AiUsage,
  StructuredAnswer,
  StructuredRequest,
  WebSearchRequest,
  WebSearchResult,
  Citation,
} from "./ai-provider.js";
import { DEFAULT_SEARCHES_PER_CALL } from "./ai-prices.js";
import { ANTHROPIC_MESSAGES_URL } from "./ai-endpoint.js";
import { JobRadarError } from "./errors.js";
import type { JsonSchema } from "./json-schema.js";
import type { Transport, TransportResponse } from "./transport.js";

/** The API version header value. It is a fixed date, not a model or release channel. */
export const ANTHROPIC_VERSION = "2023-06-01";

const WEB_SEARCH_TOOL = { type: "web_search_20250305", name: "web_search" } as const;
/**
 * Claude Sonnet 5.5, the default model of the research task, answers a forced `tool_choice` of type `tool` or `any`
 * with HTTP 400 (observed 2026-12-15), so the search is requested with the default `auto` choice and steered by this system prompt instead.
 */
const WEB_SEARCH_SYSTEM = "Answer the user's question from the results of the web_search tool. Always search the web before you answer; never answer from memory alone.";
/** The longest part of an error answer's message that goes into an error, so a page of HTML never fills the screen. */
const MAX_ERROR_DETAIL_CHARS = 300;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_MAX_SEARCHES = DEFAULT_SEARCHES_PER_CALL;
/** A paused web search turn is continued at most this many times. */
const MAX_PAUSE_CONTINUATIONS = 3;

/**
 * Timeouts per operation, in milliseconds. The transport's default of 15 s fits a posting, not a model call:
 * structured generation over text can take half a minute, PDF extraction and web search (several searches in
 * one call) up to two minutes.
 */
export const ANTHROPIC_DEFAULT_TIMEOUTS_MS = { structured: 60_000, pdf: 120_000, search: 120_000 } as const;

export interface AnthropicProviderOptions {
  /** Every request goes through it; the adapter never touches the network itself. */
  transport: Transport;
  /** Sent only in the `x-api-key` header; never put into an error message or a record. */
  apiKey: string;
  /** Upper limit for the answer's tokens per request. Defaults to 8192. */
  maxTokens?: number;
  /** Upper limit for searches per web search call. Defaults to 5. */
  maxSearches?: number;
  /** Timeouts in milliseconds per operation; see `ANTHROPIC_DEFAULT_TIMEOUTS_MS` for the defaults. */
  timeoutsMs?: Partial<Record<keyof typeof ANTHROPIC_DEFAULT_TIMEOUTS_MS, number>>;
}

const CAPABILITIES: AiCapabilities = { structuredOutput: true, pdfInput: true, embeddings: false, webSearch: true };

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(what: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Anthropic's answer was not in the expected shape: ${what}`);
}

/**
 * Anthropic's structured output supports less of JSON Schema than the core validates: it needs
 * `additionalProperties: false` on every object and rejects numeric and string bounds (`minimum`, `maximum`,
 * `minLength`, `maxLength`) and array bounds beyond `minItems` of 0 or 1 (documented under "JSON Schema
 * limitations" of the structured outputs page, checked 2026-12-12). Those are dropped from the request only;
 * `minItems` 0 and 1 are kept, and so is `pattern`, which the page lists as supported for a subset of regular
 * expressions (no look-around, no back-references; the schemas of the core stay within it). The core still validates the answer against the full schema.
 */
function toProviderSchema(schema: JsonSchema): Json {
  const { minimum: _min, maximum: _max, minLength: _minLength, maxItems: _maxItems, minItems, ...kept } = schema;
  const result: Json = { ...kept };
  if (minItems === 0 || minItems === 1) result.minItems = minItems;
  if (schema.properties) {
    result.properties = Object.fromEntries(Object.entries(schema.properties).map(([name, child]) => [name, toProviderSchema(child)]));
  }
  if (schema.items) result.items = toProviderSchema(schema.items);
  const types = typeof schema.type === "string" ? [schema.type] : (schema.type ?? []);
  if (types.includes("object") && schema.additionalProperties === undefined) result.additionalProperties = false;
  return result;
}

function usageOf(body: Json): AiUsage | undefined {
  const { usage } = body;
  if (!isRecord(usage)) return undefined;
  const { input_tokens: input, output_tokens: output } = usage;
  if (typeof input !== "number" || typeof output !== "number") return undefined;
  return { inputTokens: input, outputTokens: output };
}

/** The `error.message` of an error answer (`{"type":"error","error":{"type":...,"message":...}}`), or undefined. */
function errorMessageOf(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    const error = isRecord(parsed) ? parsed.error : undefined;
    return isRecord(error) && typeof error.message === "string" && error.message.trim() ? error.message.trim() : undefined;
  } catch {
    return undefined;
  }
}

function withDetail(message: string, detail: string | undefined): string {
  if (!detail) return message;
  const short = detail.length > MAX_ERROR_DETAIL_CHARS ? `${detail.slice(0, MAX_ERROR_DETAIL_CHARS)}…` : detail;
  return `${message}: ${short}`;
}

function statusError(status: number, text: string): JobRadarError {
  const detail = errorMessageOf(text);
  // Anthropic reports an exhausted credit balance as HTTP 400 with an `invalid_request_error`.
  if (status === 400 && detail && /credit balance/i.test(detail)) {
    return new JobRadarError("UNAUTHORIZED", "Anthropic answered with HTTP 400: the credit balance of the account is used up, add credit in the Anthropic console");
  }
  if (status === 401 || status === 402 || status === 403) {
    return new JobRadarError("UNAUTHORIZED", withDetail(`Anthropic answered with HTTP ${status}: the API key is missing, not accepted or has no credit`, detail));
  }
  if (status === 429) return new JobRadarError("RATE_LIMITED", withDetail("Anthropic answered with HTTP 429: rate limit reached, try again later", detail));
  if (status >= 500) return new JobRadarError("NETWORK", withDetail(`Anthropic answered with HTTP ${status}: the service is unavailable or overloaded`, detail));
  return new JobRadarError("UNEXPECTED_RESPONSE", withDetail(`Anthropic answered with HTTP ${status}`, detail));
}

function contentBlocks(body: Json): Json[] {
  if (!Array.isArray(body.content)) throw unexpected("no content list");
  return body.content.filter(isRecord);
}

function textOf(blocks: readonly Json[]): string {
  return blocks.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("");
}

function citationsOf(blocks: readonly Json[]): Citation[] {
  const byUrl = new Map<string, Citation>();
  for (const block of blocks) {
    if (block.type !== "text" || !Array.isArray(block.citations)) continue;
    for (const citation of block.citations) {
      if (!isRecord(citation) || citation.type !== "web_search_result_location") continue;
      const { url, title, cited_text: quote } = citation;
      if (typeof url !== "string" || byUrl.has(url)) continue;
      byUrl.set(url, { url, title: typeof title === "string" ? title : url, ...(typeof quote === "string" && quote ? { quote } : {}) });
    }
  }
  return [...byUrl.values()];
}

/** A search that failed inside an answer with HTTP 200: the tool result holds an error object instead of results. */
function searchFailure(blocks: readonly Json[]): JobRadarError | undefined {
  for (const block of blocks) {
    if (block.type !== "web_search_tool_result" || !isRecord(block.content) || block.content.type !== "web_search_tool_result_error") continue;
    const code = block.content.error_code;
    if (code === "too_many_requests") return new JobRadarError("RATE_LIMITED", "Anthropic's web search is rate limited, try again later");
    return new JobRadarError("UNEXPECTED_RESPONSE", `Anthropic's web search failed: ${typeof code === "string" ? code : "unknown error"}`);
  }
  return undefined;
}

/** The searches that ran: those the model started, less those whose result is an error, which Anthropic does not charge for. */
function searchesRun(blocks: readonly Json[]): number {
  const started = blocks.filter((block) => block.type === "server_tool_use" && block.name === WEB_SEARCH_TOOL.name).length;
  const failed = blocks.filter((block) => block.type === "web_search_tool_result" && isRecord(block.content) && block.content.type === "web_search_tool_result_error").length;
  return Math.max(0, started - failed);
}

/**
 * The Anthropic adapter: structured generation (optionally over a PDF) and web search with citations. It has no
 * embeddings. It builds Messages API requests, including the header that allows calls from a browser, and parses
 * the answers; every request goes through the injected transport.
 *
 * The model id comes from the caller and is used as given: pin a dated or versioned id, never an alias.
 */
export function anthropicProvider(options: AnthropicProviderOptions): AiProvider {
  const { transport, apiKey } = options;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const maxSearches = options.maxSearches ?? DEFAULT_MAX_SEARCHES;
  const timeouts = { ...ANTHROPIC_DEFAULT_TIMEOUTS_MS, ...options.timeoutsMs };

  function scrub(message: string): string {
    return apiKey ? message.split(apiKey).join("[key]") : message;
  }

  async function send(body: Json, timeoutMs: number): Promise<Json> {
    let response: TransportResponse;
    try {
      response = await transport({
        url: ANTHROPIC_MESSAGES_URL,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
        timeoutMs,
        errorBody: true,
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError(error.code, scrub(error.message));
      throw new JobRadarError("NETWORK", scrub(`Could not reach Anthropic: ${String(error)}`));
    }
    if (response.status < 200 || response.status >= 300) {
      // Scrub before the detail is shortened: a key cut in two by the limit would no longer match.
      const error = statusError(response.status, scrub(response.text));
      throw new JobRadarError(error.code, scrub(error.message));
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw unexpected("not JSON");
    }
    if (!isRecord(parsed)) throw unexpected("not an object");
    return parsed;
  }

  return {
    id: "anthropic",
    capabilities: CAPABILITIES,

    async generateStructured(request: StructuredRequest): Promise<StructuredAnswer> {
      const content: Json[] = [];
      if (request.document) {
        content.push({ type: "document", source: { type: "base64", media_type: request.document.mediaType, data: request.document.base64 } });
      }
      if (request.cachePrefix) content.push({ type: "text", text: request.cachePrefix, cache_control: { type: "ephemeral" } });
      content.push({ type: "text", text: request.prompt });
      const body = await send(
        {
          model: request.model,
          max_tokens: maxTokens,
          messages: [{ role: "user", content }],
          output_config: { format: { type: "json_schema", schema: toProviderSchema(request.schema) } },
        },
        request.document ? timeouts.pdf : timeouts.structured,
      );
      if (body.stop_reason === "refusal") throw new JobRadarError("INVALID_MODEL_OUTPUT", "The model refused to answer the request");
      // A cut-off or paused answer would fail validation and be paid for again as a repair: fail instead.
      if (body.stop_reason === "max_tokens") {
        throw new JobRadarError("INVALID_MODEL_OUTPUT", `The model's answer was cut off at the limit of ${maxTokens} tokens; raise the limit or shorten the request`);
      }
      if (body.stop_reason === "pause_turn") throw unexpected("the model paused the turn of a request without tools");
      const text = textOf(contentBlocks(body));
      if (!text) throw unexpected("no text block");
      const usage = usageOf(body);
      return { text, ...(usage ? { usage } : {}) };
    },

    async searchWeb(request: WebSearchRequest): Promise<WebSearchResult> {
      const messages: Json[] = [{ role: "user", content: request.query }];
      const blocks: Json[] = [];
      let usage: AiUsage | undefined;
      let stopReason: unknown;
      for (let continuation = 0; ; continuation++) {
        const body = await send(
          {
            model: request.model,
            max_tokens: maxTokens,
            system: WEB_SEARCH_SYSTEM,
            messages,
            tools: [{ ...WEB_SEARCH_TOOL, max_uses: maxSearches }],
          },
          timeouts.search,
        );
        const turn = contentBlocks(body);
        blocks.push(...turn);
        const turnUsage = usageOf(body);
        if (turnUsage) usage = { inputTokens: (usage?.inputTokens ?? 0) + turnUsage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + turnUsage.outputTokens };
        stopReason = body.stop_reason;
        if (body.stop_reason !== "pause_turn") break;
        // The server paused a long search turn: send it back as it is and the model carries on.
        if (continuation >= MAX_PAUSE_CONTINUATIONS) throw unexpected(`the turn was still paused after ${MAX_PAUSE_CONTINUATIONS} continuations`);
        messages.push({ role: "assistant", content: turn });
      }
      // A cut-off answer would be used with its sentence half written and its citations missing: fail, as a structured answer does.
      if (stopReason === "max_tokens") {
        throw new JobRadarError("INVALID_MODEL_OUTPUT", `The model's answer was cut off at the limit of ${maxTokens} tokens; raise the limit or shorten the request`);
      }
      const citations = citationsOf(blocks);
      // One failed search does not discard an answer that a later search backed with citations.
      const failure = citations.length === 0 ? searchFailure(blocks) : undefined;
      if (failure) throw failure;
      return { text: textOf(blocks), citations, searches: searchesRun(blocks), ...(usage ? { usage } : {}) };
    },
  };
}
