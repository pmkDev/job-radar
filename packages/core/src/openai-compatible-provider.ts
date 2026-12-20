import type { AiCapabilities, AiProvider, AiUsage, EmbeddingRequest, EmbeddingResult, StructuredAnswer, StructuredRequest } from "./ai-provider.js";
import { checkAiEndpoint, OLLAMA_ENDPOINT, OPENAI_ENDPOINT } from "./ai-endpoint.js";
import { JobRadarError } from "./errors.js";
import type { Transport, TransportResponse } from "./transport.js";

const DEFAULT_MAX_TOKENS = 8192;
/**
 * Ollama's first request loads the model into memory, which can take well over the transport's 15 s; a cold start
 * of a 14b model on a laptop needs a minute or more. OpenAI keeps the transport's own timeout.
 */
export const OLLAMA_REQUEST_TIMEOUT_MS = 180_000;
/** The most texts one embeddings request carries (OpenAI accepts up to 2048). */
const EMBED_BATCH_SIZE = 100;

/** Which service the endpoint belongs to. They share the API's shape and differ in the details named below. */
export type OpenAiCompatibleFlavor = "openai" | "ollama";

export interface OpenAiCompatibleProviderOptions {
  /** Every request goes through it; the adapter never touches the network itself. */
  transport: Transport;
  flavor: OpenAiCompatibleFlavor;
  /**
   * Sent only in the `Authorization` header, never in the URL; never put into an error message or a record.
   * Required for `openai` (a request without one fails with `UNAUTHORIZED` before it is sent), optional for `ollama`.
   */
  apiKey?: string;
  /** Where the API lives. Defaults to OpenAI's or Ollama's own address. Checked when the adapter is created. */
  endpoint?: string;
  /** Allows an endpoint other than the fixed ones. Off unless the page is not bound to a static policy. */
  customEndpoint?: boolean;
  /** Endpoints besides the fixed ones that are allowed without `customEndpoint` (a self-hosted build's list). */
  allowedEndpoints?: readonly string[];
  /** Upper limit for the answer's tokens per request, reasoning included. Defaults to 8192. */
  maxTokens?: number;
  /** Timeout per request in milliseconds. Defaults to `OLLAMA_REQUEST_TIMEOUT_MS` for Ollama and to the transport's own for OpenAI. */
  timeoutMs?: number;
}

/** No PDF input and no web search: the chat completions API takes neither in a form both services share. */
const CAPABILITIES: AiCapabilities = { structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false };

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const NAMES: Record<OpenAiCompatibleFlavor, string> = { openai: "OpenAI", ollama: "Ollama" };

/**
 * Whether the body of a 404 says that the model is missing. Ollama answers `{"error":"model \"x\" not found, ..."}`
 * and OpenAI `{"error":{"code":"model_not_found",...}}`; a wrong path or host gives plain text, HTML or nothing.
 * Only the classification is used, never the text of the body.
 */
function namesMissingModel(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  const error = isRecord(parsed) ? parsed.error : undefined;
  if (isRecord(error) && error.code === "model_not_found") return true;
  const message = typeof error === "string" ? error : isRecord(error) && typeof error.message === "string" ? error.message : "";
  return /\bmodel\b/i.test(message) && /not found|does not exist|try pulling/i.test(message);
}

/**
 * The adapter for OpenAI and Ollama, which both serve the OpenAI chat completions and embeddings API: structured
 * generation from text (`response_format` with a JSON schema) and embeddings. No PDF input and no web search.
 *
 * Differences: OpenAI needs a key and takes the answer limit as `max_completion_tokens` (its reasoning models
 * reject `max_tokens`); Ollama needs no key and takes `max_tokens`. From a browser, a failed connection to Ollama
 * most often means that the page's origin is not in `OLLAMA_ORIGINS` (Ollama answers 403, which the browser
 * reports as a CORS failure) or that the browser's local network access was denied, so the error says so.
 * The model id comes from the caller and is used as given: pin a versioned id (an Ollama id needs a tag).
 */
export function openAiCompatibleProvider(options: OpenAiCompatibleProviderOptions): AiProvider {
  const { transport, flavor } = options;
  const apiKey = options.apiKey ?? "";
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const name = NAMES[flavor];
  const timeoutMs = options.timeoutMs ?? (flavor === "ollama" ? OLLAMA_REQUEST_TIMEOUT_MS : undefined);
  const checked = checkAiEndpoint(options.endpoint ?? (flavor === "openai" ? OPENAI_ENDPOINT : OLLAMA_ENDPOINT), { custom: options.customEndpoint === true, allowed: options.allowedEndpoints ?? [] });
  if (!checked.ok) throw new JobRadarError("INVALID_CONFIG", `The ${name} endpoint is not usable: ${checked.message}`);
  const { endpoint } = checked;

  function scrub(message: string): string {
    if (!apiKey) return message;
    return message.split(apiKey).join("[key]").split(encodeURIComponent(apiKey)).join("[key]");
  }

  function unexpected(what: string): JobRadarError {
    return new JobRadarError("UNEXPECTED_RESPONSE", `${name}'s answer was not in the expected shape: ${what}`);
  }

  function unreachable(detail: string): JobRadarError {
    if (flavor === "ollama") {
      return new JobRadarError(
        "NETWORK",
        scrub(`Could not reach Ollama at ${endpoint}: it may not be running, this page's origin may not be allowed (OLLAMA_ORIGINS), or the browser's local network access was denied. ${detail}`.trim()),
      );
    }
    return new JobRadarError("NETWORK", scrub(`Could not reach ${name} at ${endpoint}: ${detail}`));
  }

  function statusError(status: number, model: string, text: string): JobRadarError {
    // Ollama answers a request from an origin it does not allow with 403; a browser shows it as a failed connection.
    if (flavor === "ollama" && status === 403) {
      // A key was sent: a proxy in front of Ollama may have refused it, which is as likely as the origin setting.
      if (apiKey) {
        return new JobRadarError(
          "REQUEST_REFUSED",
          "Ollama answered with HTTP 403: either this page's origin is not allowed (OLLAMA_ORIGINS) or the key was not accepted by a proxy in front of Ollama.",
        );
      }
      return unreachable("Ollama answered with HTTP 403: this page's origin is not allowed (OLLAMA_ORIGINS).");
    }
    if (status === 401 || status === 402 || status === 403) {
      return new JobRadarError("UNAUTHORIZED", `${name} answered with HTTP ${status}: the API key is missing, not accepted or has no credit`);
    }
    if (status === 404) {
      // Only an answer that names the model is a missing model; any other 404 means the URL is wrong.
      if (!namesMissingModel(text)) {
        return new JobRadarError("ENDPOINT_NOT_FOUND", `${name} answered with HTTP 404 at ${endpoint}: nothing is served at this address, so the endpoint is probably wrong`);
      }
      const hint = flavor === "ollama" ? `is not installed (run "ollama pull ${model}")` : "does not exist or the key has no access to it";
      return new JobRadarError("MODEL_NOT_FOUND", `${name} answered with HTTP 404: the model "${model}" ${hint}`);
    }
    if (status === 429) return new JobRadarError("RATE_LIMITED", `${name} answered with HTTP 429: rate limit or quota reached, try again later`);
    if (status >= 500) return new JobRadarError("NETWORK", `${name} answered with HTTP ${status}: the service is unavailable or overloaded`);
    return new JobRadarError("UNEXPECTED_RESPONSE", `${name} answered with HTTP ${status}`);
  }

  async function send(path: "chat/completions" | "embeddings", model: string, body: Json): Promise<Json> {
    if (flavor === "openai" && apiKey === "") throw new JobRadarError("UNAUTHORIZED", "OpenAI needs an API key");
    let response: TransportResponse;
    try {
      response = await transport({
        url: `${endpoint}/${path}`,
        method: "POST",
        headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify(body),
        errorBody: true,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });
    } catch (error) {
      // A failure of another kind (a response that is too large) keeps its code and gets no connection advice.
      if (error instanceof JobRadarError && error.code !== "NETWORK") throw new JobRadarError(error.code, scrub(error.message));
      const detail = error instanceof JobRadarError ? error.message : String(error);
      throw unreachable(scrub(detail));
    }
    if (response.status < 200 || response.status >= 300) throw statusError(response.status, model, response.text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw unexpected("not JSON");
    }
    if (!isRecord(parsed)) throw unexpected("not an object");
    return parsed;
  }

  function usageOf(body: Json): AiUsage | undefined {
    const { usage } = body;
    if (!isRecord(usage) || typeof usage.prompt_tokens !== "number") return undefined;
    return { inputTokens: usage.prompt_tokens, outputTokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : 0 };
  }

  function vectorOf(item: unknown): number[] {
    if (!isRecord(item) || !Array.isArray(item.embedding) || !item.embedding.every((value) => typeof value === "number")) throw unexpected("an embedding without numbers");
    return item.embedding as number[];
  }

  return {
    id: flavor,
    capabilities: CAPABILITIES,

    async generateStructured(request: StructuredRequest): Promise<StructuredAnswer> {
      if (request.document) throw new JobRadarError("UNSUPPORTED_CAPABILITY", `The AI provider "${flavor}" does not support PDF input`);
      const body = await send("chat/completions", request.model, {
        model: request.model,
        messages: [{ role: "user", content: request.cachePrefix ? `${request.cachePrefix}\n\n${request.prompt}` : request.prompt }],
        response_format: { type: "json_schema", json_schema: { name: "answer", schema: request.schema } },
        [flavor === "openai" ? "max_completion_tokens" : "max_tokens"]: maxTokens,
      });
      const choice = Array.isArray(body.choices) ? body.choices.find(isRecord) : undefined;
      if (!choice) throw unexpected("no choice");
      const message = isRecord(choice.message) ? choice.message : undefined;
      if (typeof message?.refusal === "string" && message.refusal !== "") throw new JobRadarError("INVALID_MODEL_OUTPUT", `${name} refused to answer: ${message.refusal}`);
      if (choice.finish_reason === "content_filter") throw new JobRadarError("INVALID_MODEL_OUTPUT", `${name} gave no answer: content filter`);
      const text = typeof message?.content === "string" ? message.content : "";
      if (text === "") {
        const reason = typeof choice.finish_reason === "string" ? ` (finish reason ${choice.finish_reason})` : "";
        throw unexpected(`no text${reason}`);
      }
      const usage = usageOf(body);
      return { text, ...(usage ? { usage } : {}) };
    },

    async embed(request: EmbeddingRequest): Promise<EmbeddingResult> {
      const vectors: number[][] = [];
      let inputTokens: number | undefined;
      for (let start = 0; start < request.texts.length; start += EMBED_BATCH_SIZE) {
        const batch = request.texts.slice(start, start + EMBED_BATCH_SIZE);
        const body = await send("embeddings", request.model, { model: request.model, input: batch });
        if (!Array.isArray(body.data) || body.data.length !== batch.length) throw unexpected("not one embedding per text");
        // The answer names each embedding's position; it is not promised to come in order.
        const ordered = body.data.every((item) => isRecord(item) && typeof item.index === "number")
          ? [...body.data].sort((a, b) => (a as { index: number }).index - (b as { index: number }).index)
          : body.data;
        vectors.push(...ordered.map(vectorOf));
        const usage = usageOf(body);
        if (usage) inputTokens = (inputTokens ?? 0) + usage.inputTokens;
      }
      return { vectors, ...(inputTokens === undefined ? {} : { usage: { inputTokens, outputTokens: 0 } }) };
    },
  };
}
