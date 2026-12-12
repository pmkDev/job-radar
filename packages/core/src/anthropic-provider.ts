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
import { ANTHROPIC_MESSAGES_URL } from "./ai-endpoint.js";
import { JobRadarError } from "./errors.js";
import type { JsonSchema } from "./json-schema.js";
import type { Transport, TransportResponse } from "./transport.js";

/** The API version header value. It is a fixed date, not a model or release channel. */
export const ANTHROPIC_VERSION = "2023-06-01";

const WEB_SEARCH_TOOL = { type: "web_search_20250305", name: "web_search" } as const;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_MAX_SEARCHES = 5;

export interface AnthropicProviderOptions {
  /** Every request goes through it; the adapter never touches the network itself. */
  transport: Transport;
  /** Sent only in the `x-api-key` header; never put into an error message or a record. */
  apiKey: string;
  /** Upper limit for the answer's tokens per request. Defaults to 8192. */
  maxTokens?: number;
  /** Upper limit for searches per web search call. Defaults to 5. */
  maxSearches?: number;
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
 * `additionalProperties: false` on every object and rejects numeric and length bounds. The bounds are dropped
 * from the request only; the core still validates the answer against the full schema.
 */
function toProviderSchema(schema: JsonSchema): Json {
  const { minimum: _min, maximum: _max, minLength: _minLength, minItems: _minItems, maxItems: _maxItems, ...kept } = schema;
  const result: Json = { ...kept };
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

function statusError(status: number): JobRadarError {
  if (status === 401 || status === 402 || status === 403) {
    return new JobRadarError("UNAUTHORIZED", `Anthropic answered with HTTP ${status}: the API key is missing, not accepted or has no credit`);
  }
  if (status === 429) return new JobRadarError("RATE_LIMITED", "Anthropic answered with HTTP 429: rate limit reached, try again later");
  if (status >= 500) return new JobRadarError("NETWORK", `Anthropic answered with HTTP ${status}: the service is unavailable or overloaded`);
  return new JobRadarError("UNEXPECTED_RESPONSE", `Anthropic answered with HTTP ${status}`);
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

  function scrub(message: string): string {
    return apiKey ? message.split(apiKey).join("[key]") : message;
  }

  async function send(body: Json): Promise<Json> {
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
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError(error.code, scrub(error.message));
      throw new JobRadarError("NETWORK", scrub(`Could not reach Anthropic: ${String(error)}`));
    }
    if (response.status < 200 || response.status >= 300) throw statusError(response.status);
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
      content.push({ type: "text", text: request.prompt });
      const body = await send({
        model: request.model,
        max_tokens: maxTokens,
        messages: [{ role: "user", content }],
        output_config: { format: { type: "json_schema", schema: toProviderSchema(request.schema) } },
      });
      if (body.stop_reason === "refusal") throw new JobRadarError("INVALID_MODEL_OUTPUT", "The model refused to answer the request");
      const text = textOf(contentBlocks(body));
      if (!text) throw unexpected("no text block");
      const usage = usageOf(body);
      return { text, ...(usage ? { usage } : {}) };
    },

    async searchWeb(request: WebSearchRequest): Promise<WebSearchResult> {
      const body = await send({
        model: request.model,
        max_tokens: maxTokens,
        messages: [{ role: "user", content: request.query }],
        tools: [{ ...WEB_SEARCH_TOOL, max_uses: maxSearches }],
        tool_choice: { type: "tool", name: WEB_SEARCH_TOOL.name },
      });
      const blocks = contentBlocks(body);
      const citations = citationsOf(blocks);
      // One failed search does not discard an answer that a later search backed with citations.
      const failure = citations.length === 0 ? searchFailure(blocks) : undefined;
      if (failure) throw failure;
      const usage = usageOf(body);
      return { text: textOf(blocks), citations, ...(usage ? { usage } : {}) };
    },
  };
}
