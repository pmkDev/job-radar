import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseAllowedOrigins } from "./origins.js";
import { handleProxyRequest, type RateLimiter } from "./proxy.js";
import type { Upstream } from "./upstreams.js";

export interface ProxyServerOptions {
  /** Counts the requests per client; the same interface as the Worker's `RATE_LIMITER`. */
  rateLimiter: RateLimiter;
  /** Extra origins that may use the proxy, already checked (`parseAllowedOrigins`). */
  allowedOrigins?: readonly string[];
  /**
   * How many reverse proxies sit in front of this server and append to `X-Forwarded-For`. 0 (the default) trusts the
   * header never and counts clients by their connection's address. With n, the client is the nth entry from the
   * right: the one the outermost trusted proxy appended, not anything the client wrote itself.
   */
  trustedProxies?: number;
  /** Treats a request without `Origin` but with `Sec-Fetch-Site: same-origin` as the page's own (see `ProxyOptions.sameOrigin`). */
  sameOrigin?: boolean;
  /** The `fetch` that reaches the upstream; defaults to the global one. */
  fetch?: typeof fetch;
  upstreams?: readonly Upstream[];
  timeoutMs?: number;
  /** Called with a failure of the server itself. It gets the error's name and code only, never a message that could hold a URL. Defaults to `console.error`. */
  onError?: (description: string) => void;
}

/** The requests' base; only the path and query of a request are ever read from it. */
const BASE = "http://proxy.invalid";

const NO_STORE = { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" };

/** What an error is called in the log: its name and code, never its message (a failed fetch's message can hold the URL). */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

/** The address rate limiting counts a request under. */
export function clientKeyOf(request: IncomingMessage, trustedProxies: number): string {
  if (trustedProxies > 0) {
    const forwarded = [request.headers["x-forwarded-for"]].flat().join(",").split(",").map((part) => part.trim()).filter((part) => part !== "");
    const entry = forwarded[forwarded.length - trustedProxies];
    if (entry) return entry;
  }
  return request.socket.remoteAddress ?? "unknown";
}

function plain(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, NO_STORE).end(text);
}

/**
 * The proxy as a Node HTTP server. It turns each request into a web `Request` and hands it to the same handler the
 * Worker uses (`handleProxyRequest`), so the allowlist and every guarantee are the Worker's. What it adds: the memory rate
 * limiter's interface, the client address (from `X-Forwarded-For` only behind a trusted proxy), `GET /healthz`, which
 * never touches an upstream, and no logging of requests.
 */
export function createProxyServer(options: ProxyServerOptions): Server {
  const { rateLimiter, trustedProxies = 0 } = options;
  const report = options.onError ?? ((description: string) => console.error(`job-radar proxy: ${description}`));

  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const target = request.url ?? "/";
    if (!target.startsWith("/")) return plain(response, 400, "Bad request");
    if (request.method === "GET" && target.split("?", 1)[0] === "/healthz") return plain(response, 200, "ok");

    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) for (const single of [value ?? []].flat()) headers.append(name, single);
    let webRequest: Request;
    try {
      webRequest = new Request(`${BASE}${target}`, { method: request.method ?? "GET", headers });
    } catch {
      // A method the web `Request` refuses (TRACE, CONNECT) or an address it cannot read.
      return plain(response, 405, "Only GET");
    }
    const key = clientKeyOf(request, trustedProxies);
    const answer = await handleProxyRequest(
      webRequest,
      { RATE_LIMITER: rateLimiter },
      {
        clientKey: () => key,
        ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
        ...(options.sameOrigin ? { sameOrigin: true } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.upstreams ? { upstreams: options.upstreams } : {}),
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      },
    );
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (!answer.body) {
      response.end();
      return;
    }
    // A client that leaves, or an upstream that breaks off, ends the stream; neither is worth a log line.
    await pipeline(Readable.fromWeb(answer.body), response).catch(() => undefined);
  }

  // A small header limit: the requests of the web app carry one custom header.
  return createServer({ maxHeaderSize: 8192 }, (request, response) => {
    serve(request, response).catch((error: unknown) => {
      report(describe(error));
      if (response.headersSent) response.destroy();
      else plain(response, 500, "Internal error");
    });
  });
}

/** The settings of the Node runtime, read from the environment. */
export interface ProxyConfig {
  port: number;
  host: string;
  allowedOrigins: readonly string[];
  trustedProxies: number;
  sameOrigin: boolean;
}

/**
 * Reads `PORT` (default 8787), `HOST` (default 127.0.0.1; a container sets 0.0.0.0), `ALLOWED_ORIGINS`, `TRUST_PROXY`
 * (a number of trusted proxies; `1` or `true` for one, unset or `0` for none) and `SAME_ORIGIN` (`1` to treat the page's own
 * requests as allowed). A value that is not usable is an error, so that a typo never leaves the proxy more open than meant.
 */
export function proxyConfigFromEnv(env: Readonly<Record<string, string | undefined>>): ProxyConfig {
  const port = env.PORT === undefined || env.PORT === "" ? 8787 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("PORT must be a port number");
  const { origins, invalid } = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (invalid.length > 0) throw new Error(`ALLOWED_ORIGINS has entries that are no exact origin (https://host[:port], http only on localhost): ${invalid.join(", ")}`);
  const trust = (env.TRUST_PROXY ?? "").trim().toLowerCase();
  const trustedProxies = trust === "" || trust === "0" || trust === "false" ? 0 : trust === "true" ? 1 : Number(trust);
  if (!Number.isInteger(trustedProxies) || trustedProxies < 0 || trustedProxies > 10) throw new Error("TRUST_PROXY must be 0, 1 (or true) or the number of proxies in front");
  const same = env.SAME_ORIGIN ?? "";
  if (!["", "0", "1"].includes(same)) throw new Error("SAME_ORIGIN must be 1 or 0");
  const sameOrigin = same === "1";
  return { port, host: env.HOST || "127.0.0.1", allowedOrigins: origins, trustedProxies, sameOrigin };
}
