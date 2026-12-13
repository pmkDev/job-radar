import { JobRadarError } from "./errors.js";

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;
/** The most bytes of an error answer's body the transport hands on; the rest is dropped, never an error. */
export const ERROR_BODY_MAX_BYTES = 16 * 1024;

/** What the runner knows about a cached response, so that the source can answer "unchanged". */
export interface Validators {
  etag?: string;
  lastModified?: string;
}

export interface TransportRequest {
  url: string;
  method: "GET" | "POST";
  headers: Readonly<Record<string, string>>;
  body?: string;
  /**
   * Present when the runner revalidates a cached response. The transport makes the request
   * conditional its own way; a 304 answer means the cached response is still current.
   */
  validators?: Validators;
  /** Overrides the transport's timeout for this request, in milliseconds (a PDF or a web search takes longer than a posting). */
  timeoutMs?: number;
  /**
   * Return the body of a non-2xx answer in `text` too, so that the caller can read the error. Off by default.
   * The body is cut at `ERROR_BODY_MAX_BYTES`; it is for the caller to classify, never to log or show.
   */
  errorBody?: boolean;
}

export interface TransportResponse {
  status: number;
  /** Empty for a status outside 2xx, unless the request asked for `errorBody` (then at most `ERROR_BODY_MAX_BYTES` of it). */
  text: string;
  /** Header names in lower case. */
  headers: Readonly<Record<string, string>>;
  /** Bytes of the body as received. */
  bytes: number;
}

/**
 * Sends one HTTP request. Any status comes back as a response; a failed connection, a timeout or a
 * body above the size limit throws a `JobRadarError` (`NETWORK`, `RESPONSE_TOO_LARGE`).
 */
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

/**
 * How a revalidation is sent. `browser-cache`: no `If-*` headers (they would trigger CORS
 * preflights); the request asks the browser to revalidate its own HTTP cache (`cache: "no-cache"`)
 * and gets 200 either way. `headers`: `If-None-Match`/`If-Modified-Since` together with
 * `Cache-Control: max-age=0` (without it, `fetch` adds `no-cache`, and Express-based servers then
 * never answer 304); the source may answer 304.
 */
export type Revalidation = "browser-cache" | "headers";

export interface FetchTransportOptions {
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
  /** Defaults to `browser-cache`; the Node transport of `@job-radar/core/node` uses `headers`. */
  revalidation?: Revalidation;
}

function tooLarge(maxBytes: number): JobRadarError {
  return new JobRadarError("RESPONSE_TOO_LARGE", `Response is larger than ${maxBytes} bytes`);
}

/** Reads the body as text, refusing more than `maxBytes` whatever the size header claims. */
async function readLimited(response: Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);
  if (!response.body) return { text: "", bytes: 0 };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { text: text + decoder.decode(), bytes };
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw tooLarge(maxBytes);
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Reads at most `maxBytes` of an error answer's body and drops the rest: an error is still reported whatever its size. */
async function readTruncated(response: Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  if (!response.body) return { text: "", bytes: 0 };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const kept = value.subarray(0, maxBytes - bytes);
    chunks.push(kept);
    bytes += kept.byteLength;
  }
  await reader.cancel();
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(joined), bytes };
}

function networkError(error: unknown, host: string, timeoutMs: number): JobRadarError {
  if (error instanceof JobRadarError) return error;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return new JobRadarError("NETWORK", `Request to ${host} timed out after ${timeoutMs} ms`);
  }
  return new JobRadarError("NETWORK", `Could not reach ${host}: ${String(error)}`);
}

/**
 * The request's headers, plus `If-None-Match`/`If-Modified-Since` and `Cache-Control: max-age=0` when it
 * revalidates (the `headers` revalidation). For a transport that is not bound by CORS.
 */
export function conditionalHeaders(request: TransportRequest): Record<string, string> {
  const headers = { ...request.headers };
  const { validators } = request;
  if (!validators) return headers;
  if (validators.etag) headers["if-none-match"] = validators.etag;
  if (validators.lastModified) headers["if-modified-since"] = validators.lastModified;
  if (validators.etag || validators.lastModified) headers["cache-control"] = "max-age=0";
  return headers;
}

/** The request headers and cache mode that make `request` conditional the way `revalidation` says. */
function conditional(
  request: TransportRequest,
  revalidation: Revalidation,
): { headers: Record<string, string>; cache?: "no-cache" } {
  if (request.validators && revalidation === "browser-cache") return { headers: { ...request.headers }, cache: "no-cache" };
  return { headers: conditionalHeaders(request) };
}

/** A transport over `fetch`, for browsers and Node, with a timeout and a size limit per request. */
export function fetchTransport(options: FetchTransportOptions = {}): Transport {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const revalidation = options.revalidation ?? "browser-cache";
  return async (request) => {
    const doFetch = options.fetch ?? globalThis.fetch;
    const requestTimeoutMs = request.timeoutMs ?? timeoutMs;
    try {
      const response = await doFetch(request.url, {
        method: request.method,
        ...conditional(request, revalidation),
        ...(request.body === undefined ? {} : { body: request.body }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      const headers = Object.fromEntries(response.headers);
      if (!response.ok) {
        if (request.errorBody) return { status: response.status, headers, ...(await readTruncated(response, Math.min(maxBytes, ERROR_BODY_MAX_BYTES))) };
        await response.body?.cancel();
        return { status: response.status, text: "", headers, bytes: 0 };
      }
      return { status: response.status, headers, ...(await readLimited(response, maxBytes)) };
    } catch (error) {
      throw networkError(error, URL.parse(request.url)?.host ?? request.url, requestTimeoutMs);
    }
  };
}
