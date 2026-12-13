import type {
  AiCapabilities,
  AiProvider,
  AiUsage,
  Citation,
  EmbeddingRequest,
  EmbeddingResult,
  StructuredAnswer,
  StructuredRequest,
  WebSearchRequest,
  WebSearchResult,
} from "./ai-provider.js";
import { GEMINI_API_BASE } from "./ai-endpoint.js";
import { JobRadarError } from "./errors.js";
import type { Transport, TransportResponse } from "./transport.js";

const DEFAULT_MAX_TOKENS = 8192;
/** The most texts one `batchEmbedContents` call takes. */
const EMBED_BATCH_SIZE = 100;

export interface GeminiProviderOptions {
  /** Every request goes through it; the adapter never touches the network itself. */
  transport: Transport;
  /** Sent only in the `x-goog-api-key` header, never in the URL; never put into an error message or a record. */
  apiKey: string;
  /** Upper limit for the answer's tokens per request, thinking included. Defaults to 8192. */
  maxTokens?: number;
}

const CAPABILITIES: AiCapabilities = { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true };

/** Reasons after which the model gave no usable answer, because it was blocked or stopped for content. */
const BLOCKED_FINISH_REASONS = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "LANGUAGE", "IMAGE_SAFETY"]);

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(what: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Gemini's answer was not in the expected shape: ${what}`);
}

/** What the body of a Gemini error answer says, as far as it is needed to tell the causes of a 400 apart. */
interface ErrorBody {
  /** The canonical status, such as `INVALID_ARGUMENT`, `NOT_FOUND` or `FAILED_PRECONDITION`. */
  status?: string;
  /** The `reason` of an `ErrorInfo` detail, such as `API_KEY_INVALID`. */
  reason?: string;
}

/** Reads `{ error: { status, details: [{ reason }] } }`; anything else (an empty body, HTML, a cut-off body) reads as no information. */
function errorBodyOf(text: string): ErrorBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  const error = isRecord(parsed) ? parsed.error : undefined;
  if (!isRecord(error)) return {};
  const detail = Array.isArray(error.details) ? error.details.find((item) => isRecord(item) && typeof item.reason === "string") : undefined;
  return {
    ...(typeof error.status === "string" ? { status: error.status } : {}),
    ...(isRecord(detail) && typeof detail.reason === "string" ? { reason: detail.reason } : {}),
  };
}

/**
 * Gemini answers an invalid key with HTTP 400 and the reason `API_KEY_INVALID`, the same status as a malformed
 * request or a model that is gone, so the body decides. Only the classification of the body is used, never its
 * text: the message holds what the adapter knows, not what the service wrote.
 */
function statusError(status: number, text: string, model: string): JobRadarError {
  const { status: errorStatus, reason } = errorBodyOf(text);
  if (reason === "API_KEY_INVALID" || status === 401 || status === 403) {
    return new JobRadarError("UNAUTHORIZED", `Gemini answered with HTTP ${status}: the API key is missing or not accepted, or the request was refused`);
  }
  if (errorStatus === "FAILED_PRECONDITION") {
    return new JobRadarError("UNAUTHORIZED", `Gemini answered with HTTP ${status}: the account cannot use this model yet (billing is not set up, or it is not available in this region)`);
  }
  // The host is fixed, so a 404 cannot be a wrong endpoint: it is a model that does not exist or was retired.
  if (status === 404 || errorStatus === "NOT_FOUND" || reason === "MODEL_NOT_FOUND") {
    return new JobRadarError("MODEL_NOT_FOUND", `Gemini answered with HTTP ${status}: the model "${model}" does not exist, is retired or is not available to this key`);
  }
  if (status === 400) return new JobRadarError("UNEXPECTED_RESPONSE", "Gemini answered with HTTP 400: the request was not accepted (the key itself was not named as the cause)");
  if (status === 429) return new JobRadarError("RATE_LIMITED", "Gemini answered with HTTP 429: quota or rate limit reached, try again later");
  if (status >= 500) return new JobRadarError("NETWORK", `Gemini answered with HTTP ${status}: the service is unavailable or overloaded`);
  return new JobRadarError("UNEXPECTED_RESPONSE", `Gemini answered with HTTP ${status}`);
}

function usageOf(body: Json): AiUsage | undefined {
  const { usageMetadata: usage } = body;
  if (!isRecord(usage)) return undefined;
  const { promptTokenCount: prompt, candidatesTokenCount: candidates, thoughtsTokenCount: thoughts, toolUsePromptTokenCount: toolUse } = usage;
  if (typeof prompt !== "number") return undefined;
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  // Thinking tokens are billed as output; the search results the model read are billed as input.
  return { inputTokens: prompt + count(toolUse), outputTokens: count(candidates) + count(thoughts) };
}

/** The first candidate of an answer; fails with `INVALID_MODEL_OUTPUT` when the request or the answer was blocked. */
function candidateOf(body: Json): Json {
  const candidate = Array.isArray(body.candidates) ? body.candidates.find(isRecord) : undefined;
  if (!candidate) {
    const reason = isRecord(body.promptFeedback) ? body.promptFeedback.blockReason : undefined;
    if (typeof reason === "string") throw new JobRadarError("INVALID_MODEL_OUTPUT", `Gemini blocked the request: ${reason}`);
    throw unexpected("no candidate");
  }
  return candidate;
}

function textOf(candidate: Json): string {
  const { content } = candidate;
  if (!isRecord(content) || !Array.isArray(content.parts)) return "";
  return content.parts
    .flatMap((part) => (isRecord(part) && part.thought !== true && typeof part.text === "string" ? [part.text] : []))
    .join("");
}

/**
 * The text of a candidate, which must not be empty and must be the whole answer: an answer that was cut off at the
 * token limit or stopped for content is not used, whatever partial text it holds.
 */
function answerText(candidate: Json, maxTokens: number): string {
  const reason = typeof candidate.finishReason === "string" ? candidate.finishReason : undefined;
  if (reason !== undefined && BLOCKED_FINISH_REASONS.has(reason)) {
    throw new JobRadarError("INVALID_MODEL_OUTPUT", `Gemini gave no answer: ${reason}`);
  }
  if (reason === "MAX_TOKENS") {
    throw new JobRadarError("INVALID_MODEL_OUTPUT", `The model's answer was cut off at the limit of ${maxTokens} tokens (thinking included); raise the limit or shorten the request`);
  }
  const text = textOf(candidate);
  if (text) return text;
  throw unexpected(reason !== undefined ? `no text part (finish reason ${reason})` : "no text part");
}

/** The number of queries the model ran for grounding; 0 when the answer is not grounded. */
function searchesOf(candidate: Json): number {
  const { groundingMetadata: metadata } = candidate;
  return isRecord(metadata) && Array.isArray(metadata.webSearchQueries) ? metadata.webSearchQueries.length : 0;
}

/**
 * The text segments of the answer that each grounding chunk backs, in the order of the answer's supports. Gemini gives no
 * passage of the source, only the span of the answer that cites it; a support that names no chunk or has no text is skipped.
 */
function segmentsByChunk(metadata: Json): Map<number, string[]> {
  const byChunk = new Map<number, string[]>();
  if (!Array.isArray(metadata.groundingSupports)) return byChunk;
  for (const support of metadata.groundingSupports) {
    if (!isRecord(support) || !isRecord(support.segment) || !Array.isArray(support.groundingChunkIndices)) continue;
    const text = typeof support.segment.text === "string" ? support.segment.text.replace(/\s+/g, " ").trim() : "";
    if (text === "") continue;
    for (const index of support.groundingChunkIndices) {
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0) continue;
      const segments = byChunk.get(index) ?? [];
      if (!segments.includes(text)) byChunk.set(index, [...segments, text]);
    }
  }
  return byChunk;
}

function citationsOf(candidate: Json): Citation[] {
  const { groundingMetadata: metadata } = candidate;
  if (!isRecord(metadata) || !Array.isArray(metadata.groundingChunks)) return [];
  const segments = segmentsByChunk(metadata);
  const byUrl = new Map<string, { title: string; quotes: string[] }>();
  metadata.groundingChunks.forEach((chunk: unknown, index) => {
    if (!isRecord(chunk) || !isRecord(chunk.web)) return;
    const { uri, title } = chunk.web;
    if (typeof uri !== "string") return;
    // Gemini gives the source's domain as title and a redirect link as uri. It gives no passage of the source: the quote is
    // the span of the answer that the source backs, joined over the chunks that share a link, so a source no span links to has none.
    const entry = byUrl.get(uri) ?? { title: typeof title === "string" && title ? title : uri, quotes: [] };
    for (const text of segments.get(index) ?? []) if (!entry.quotes.includes(text)) entry.quotes.push(text);
    byUrl.set(uri, entry);
  });
  return [...byUrl].map(([url, { title, quotes }]) => ({ url, title, ...(quotes.length > 0 ? { quote: quotes.join(" ") } : {}) }));
}

function vectorOf(value: unknown): number[] {
  if (!isRecord(value) || !Array.isArray(value.values) || !value.values.every((item) => typeof item === "number")) throw unexpected("an embedding without values");
  return value.values as number[];
}

/**
 * The Gemini adapter: structured generation (optionally over a PDF), embeddings and Google Search grounding with
 * citations. It builds `generateContent` and `batchEmbedContents` requests with raw `fetch`-style requests, not
 * the JS SDK: the SDK once added a header that failed the browser's CORS preflight, so only `x-goog-api-key` and
 * `content-type` are sent. The key goes in the header and never in the URL (Gemini also accepts a `key` query
 * parameter, which would end up in logs, history and error messages).
 *
 * Grounded search is a call of its own: Gemini does not document Google Search together with structured output,
 * so `searchWeb` returns text and citations and no JSON. The model id comes from the caller and is used as given:
 * pin a versioned id, never an alias.
 */
export function geminiProvider(options: GeminiProviderOptions): AiProvider {
  const { transport, apiKey } = options;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;

  function scrub(message: string): string {
    if (!apiKey) return message;
    return message.split(apiKey).join("[key]").split(encodeURIComponent(apiKey)).join("[key]");
  }

  /** Every error the adapter raises leaves through here, so that the key is scrubbed in one place whatever built the message. */
  async function guarded<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError(error.code, scrub(error.message));
      throw error;
    }
  }

  async function send(model: string, method: "generateContent" | "batchEmbedContents", body: Json): Promise<Json> {
    let response: TransportResponse;
    try {
      response = await transport({
        url: `${GEMINI_API_BASE}/${encodeURIComponent(model)}:${method}`,
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        errorBody: true,
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("NETWORK", `Could not reach Gemini: ${String(error)}`);
    }
    if (response.status < 200 || response.status >= 300) throw statusError(response.status, response.text, model);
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
    id: "gemini",
    capabilities: CAPABILITIES,

    generateStructured: (request: StructuredRequest): Promise<StructuredAnswer> => guarded(async () => {
      const parts: Json[] = [];
      if (request.document) parts.push({ inline_data: { mime_type: request.document.mediaType, data: request.document.base64 } });
      parts.push({ text: request.cachePrefix ? `${request.cachePrefix}\n\n${request.prompt}` : request.prompt });
      const body = await send(request.model, "generateContent", {
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: request.schema, maxOutputTokens: maxTokens },
      });
      const text = answerText(candidateOf(body), maxTokens);
      const usage = usageOf(body);
      return { text, ...(usage ? { usage } : {}) };
    }),

    embed: (request: EmbeddingRequest): Promise<EmbeddingResult> => guarded(async () => {
      const vectors: number[][] = [];
      let usage: AiUsage | undefined;
      // A sum over some of the batches would be an undercount, so one batch without usage means none is reported.
      let usageComplete = true;
      for (let start = 0; start < request.texts.length; start += EMBED_BATCH_SIZE) {
        const batch = request.texts.slice(start, start + EMBED_BATCH_SIZE);
        const body = await send(request.model, "batchEmbedContents", {
          requests: batch.map((text) => ({ model: `models/${request.model}`, content: { parts: [{ text }] } })),
        });
        if (!Array.isArray(body.embeddings) || body.embeddings.length !== batch.length) throw unexpected("not one embedding per text");
        vectors.push(...body.embeddings.map(vectorOf));
        const batchUsage = usageOf(body);
        if (batchUsage) usage = { inputTokens: (usage?.inputTokens ?? 0) + batchUsage.inputTokens, outputTokens: 0 };
        else usageComplete = false;
      }
      return { vectors, ...(usage && usageComplete ? { usage } : {}) };
    }),

    searchWeb: (request: WebSearchRequest): Promise<WebSearchResult> => guarded(async () => {
      const body = await send(request.model, "generateContent", {
        contents: [{ role: "user", parts: [{ text: request.query }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: maxTokens },
      });
      const candidate = candidateOf(body);
      const text = answerText(candidate, maxTokens);
      const usage = usageOf(body);
      return { text, citations: citationsOf(candidate), searches: searchesOf(candidate), ...(usage ? { usage } : {}) };
    }),
  };
}
