import { JobRadarError } from "./errors.js";

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface TransportRequest {
  url: string;
  method: "GET" | "POST";
  headers: Readonly<Record<string, string>>;
  body?: string;
}

export interface TransportResponse {
  status: number;
  /** Empty for a status outside 2xx. */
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

export interface FetchTransportOptions {
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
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

function networkError(error: unknown, host: string, timeoutMs: number): JobRadarError {
  if (error instanceof JobRadarError) return error;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return new JobRadarError("NETWORK", `Request to ${host} timed out after ${timeoutMs} ms`);
  }
  return new JobRadarError("NETWORK", `Could not reach ${host}: ${String(error)}`);
}

/** A transport over `fetch`, for browsers and Node, with a timeout and a size limit per request. */
export function fetchTransport(options: FetchTransportOptions = {}): Transport {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return async (request) => {
    const doFetch = options.fetch ?? globalThis.fetch;
    try {
      const response = await doFetch(request.url, {
        method: request.method,
        headers: request.headers,
        ...(request.body === undefined ? {} : { body: request.body }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const headers = Object.fromEntries(response.headers);
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status, text: "", headers, bytes: 0 };
      }
      return { status: response.status, headers, ...(await readLimited(response, maxBytes)) };
    } catch (error) {
      throw networkError(error, URL.parse(request.url)?.host ?? request.url, timeoutMs);
    }
  };
}
