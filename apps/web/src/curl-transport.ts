import {
  conditionalHeaders,
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  ERROR_BODY_MAX_BYTES,
  JobRadarError,
  limitConcurrency,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "@job-radar/core";
import type { DesktopChildProcesses } from "./artifact-api.js";

export interface CurlTransportOptions {
  maxBytes?: number;
  timeoutMs?: number;
  /** Requests running at once; each is a process, and an artifact may hold only 32 processes and other slots. Defaults to 6. */
  concurrency?: number;
}

/** Separates the body from what curl writes after it (`--write-out`). The body may contain it; the last two occurrences are curl's. */
const WRITE_OUT_MARKER = "\n--job-radar-curl-write-out--\n";
/** Room for curl's own output after the body when the output is checked against the size limit while it arrives. */
const WRITE_OUT_ALLOWANCE = 64 * 1024;
/** How long past its own `--max-time` curl gets before the process is stopped. */
const GRACE_MS = 5_000;
/** curl exit codes: operation timed out, maximum file size exceeded. */
const CURL_TIMED_OUT = 28;
const CURL_TOO_LARGE = 63;

/** The escapes of a double-quoted value in a curl config file. */
const CONFIG_ESCAPES: Readonly<Record<string, string>> = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t", "\v": "\\v" };

function invalidRequest(message: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", message);
}

/** `value` as a double-quoted curl config value. */
function quoted(value: string): string {
  return `"${value.replace(/[\\"\n\r\t\v]/g, (character) => CONFIG_ESCAPES[character] ?? character)}"`;
}

/**
 * The request as a curl config file, which curl reads from its standard input, so that header values (API keys among
 * them) never appear on a command line that other programs can list. A header name or value with a line break is
 * refused, without naming the value.
 */
function curlConfig(request: TransportRequest, maxBytes: number, timeoutMs: number): string {
  const lines = [
    `url = ${quoted(request.url)}`,
    "silent",
    "show-error",
    "compressed",
    "location",
    "max-redirs = 5",
    `proto = ${quoted("=http,https")}`,
    `proto-redir = ${quoted("=https")}`,
    `max-time = ${timeoutMs / 1000}`,
    `max-filesize = ${maxBytes}`,
    // `%{http_code}` and `%{size_download}` exist in every curl; an older curl than 7.83 writes nothing for `%{header_json}`.
    `write-out = ${quoted(`${WRITE_OUT_MARKER}%{http_code} %{size_download}${WRITE_OUT_MARKER}%{header_json}`)}`,
  ];
  // A body makes the request a POST by itself; an explicit method would also be kept on a 303 redirect, unlike `fetch`.
  if (request.method === "POST" && request.body === undefined) lines.push(`request = "POST"`);
  for (const [name, value] of Object.entries(conditionalHeaders(request))) {
    if (/[\r\n\0]/.test(name) || /[\r\n\0]/.test(value)) throw invalidRequest(`Request header ${JSON.stringify(name.replace(/[\r\n\0]/g, " "))} contains a line break`);
    // curl drops a header written "name:" with nothing after it; "name;" sends it empty.
    lines.push(`header = ${quoted(value === "" ? `${name};` : `${name}: ${value}`)}`);
  }
  if (request.body !== undefined) {
    if (request.body.includes("\0")) throw invalidRequest("Request body contains a NUL character");
    // `data-raw`, unlike `data`, never reads a file for a body that starts with "@".
    lines.push(`data-raw = ${quoted(request.body)}`);
  }
  return `${lines.join("\n")}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The response headers from curl's `%{header_json}` (names in lower case, every value a list), joined per name; none for anything else. */
function headersOf(text: string): Record<string, string> {
  const value = parseJson(text);
  if (!isRecord(value)) return {};
  const headers: Record<string, string> = {};
  for (const [name, values] of Object.entries(value)) {
    if (Array.isArray(values) && values.every((entry) => typeof entry === "string")) headers[name.toLowerCase()] = values.join(", ");
  }
  return headers;
}

interface CurlRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

/** What curl wrote, once the process has closed. Rejects when the desktop app cannot start it or it outlives its time. */
function runCurl(processes: DesktopChildProcesses, config: string, maxBytes: number, timeoutMs: number, host: string): Promise<CurlRun> {
  return new Promise((resolve, reject) => {
    const child = processes.spawn("curl", ["--disable", "--config", "-"]);
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };
    const stop = (error: JobRadarError) => {
      finish(() => reject(error));
      child.kill("SIGKILL").catch(() => undefined);
    };
    const timer = setTimeout(() => stop(new JobRadarError("NETWORK", `Request to ${host} timed out after ${timeoutMs} ms`)), timeoutMs + GRACE_MS);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      // A safety stop for a stream that curl's `max-filesize` cannot catch (no size announced, older curl); characters never outnumber bytes.
      if (stdout.length > maxBytes + WRITE_OUT_ALLOWANCE) stop(new JobRadarError("RESPONSE_TOO_LARGE", `Response is larger than ${maxBytes} bytes`));
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => finish(() => reject(new JobRadarError("NETWORK", `The desktop app could not run curl for ${host}: ${error.message}`))));
    child.on("close", (code) => finish(() => resolve({ code, stdout, stderr })));
    child.stdin
      .write(config)
      .then(() => child.stdin.end())
      .catch((error: unknown) => stop(new JobRadarError("NETWORK", `The desktop app could not run curl for ${host}: ${String(error)}`)));
  });
}

/** The response in curl's output: the body, then the marker with status and bytes received, then the marker and `%{header_json}`. */
function responseOf(run: CurlRun, maxBytes: number, timeoutMs: number, host: string, errorBody: boolean): TransportResponse {
  if (run.code === CURL_TIMED_OUT) throw new JobRadarError("NETWORK", `Request to ${host} timed out after ${timeoutMs} ms`);
  if (run.code === CURL_TOO_LARGE) throw new JobRadarError("RESPONSE_TOO_LARGE", `Response is larger than ${maxBytes} bytes`);
  const headerStart = run.stdout.lastIndexOf(WRITE_OUT_MARKER);
  const infoStart = headerStart > 0 ? run.stdout.lastIndexOf(WRITE_OUT_MARKER, headerStart - 1) : -1;
  const info = infoStart < 0 ? undefined : /^(\d{3}) (\d+)$/.exec(run.stdout.slice(infoStart + WRITE_OUT_MARKER.length, headerStart));
  const status = Number(info?.[1] ?? 0);
  if (run.code !== 0 || status === 0) {
    const reason = run.stderr.trim().split("\n")[0] || `curl ended with code ${String(run.code)}`;
    throw new JobRadarError("NETWORK", `Could not reach ${host}: ${reason}`);
  }
  const text = run.stdout.slice(0, infoStart);
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new JobRadarError("RESPONSE_TOO_LARGE", `Response is larger than ${maxBytes} bytes`);
  const headers = headersOf(run.stdout.slice(headerStart + WRITE_OUT_MARKER.length));
  const ok = status >= 200 && status < 300;
  // An error answer keeps its body only when the request asked for it, and then cut like the fetch transport does.
  const kept = ok ? text : errorBody ? text.slice(0, ERROR_BODY_MAX_BYTES) : "";
  return { status, text: kept, headers, bytes: Number(info?.[2] ?? 0) };
}

/**
 * A transport over curl, run as a process of the artifact installed as a desktop app. Not bound by CORS, so it reaches
 * every source; it asks for a compressed transfer, sends a revalidation with `If-*` headers (the source may answer 304)
 * and reports the bytes curl received. The timeout (a request's own `timeoutMs` wins over the transport's) and size limit of every transport apply. Response headers need
 * curl 7.83 or newer; with an older curl the headers stay empty and revalidation falls back to full loads.
 */
export function curlTransport(processes: DesktopChildProcesses, options: CurlTransportOptions = {}): Transport {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const send: Transport = async (request) => {
    const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;
    const host = hostOf(request.url);
    const run = await runCurl(processes, curlConfig(request, maxBytes, timeoutMs), maxBytes, timeoutMs, host);
    return responseOf(run, maxBytes, timeoutMs, host, request.errorBody === true);
  };
  return limitConcurrency(send, options.concurrency ?? 6);
}
