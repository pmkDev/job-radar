import { JobRadarError } from "./errors.js";
import type { FetchContext } from "./plugin.js";

type JsonResult = { ok: true; status: number; body: unknown } | { ok: false; status: number };

function tooLarge(maxBytes: number): JobRadarError {
  return new JobRadarError("RESPONSE_TOO_LARGE", `Response is larger than ${maxBytes} bytes`);
}

/** Reads the body as text, refusing more than `maxBytes` whatever the size header claims. */
async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > maxBytes) {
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

/**
 * GETs `url` within the context's timeout and size limit. Non-success statuses are returned for
 * the caller to interpret; a successful body that is not JSON is UNEXPECTED_RESPONSE.
 */
export async function getJson(url: string, context: FetchContext): Promise<JsonResult> {
  let text: string;
  let status: number;
  try {
    const response = await context.fetch(url, { signal: AbortSignal.timeout(context.timeoutMs) });
    status = response.status;
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, status };
    }
    text = await readLimited(response, context.maxBytes);
  } catch (error) {
    throw networkError(error, new URL(url).host, context.timeoutMs);
  }
  try {
    return { ok: true, status, body: JSON.parse(text) };
  } catch {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `Response from ${new URL(url).host} is not JSON`);
  }
}
