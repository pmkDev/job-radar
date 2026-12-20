import { isAllowedOrigin, parseAllowedOrigins } from "./origins.js";
import { targetOf, UPSTREAMS, type Upstream } from "./upstreams.js";

/** The part of Cloudflare's rate limiting binding the proxy uses. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The Worker's bindings, as `wrangler.toml` declares them. */
export interface ProxyEnv {
  RATE_LIMITER?: RateLimiter;
  /** Extra origins besides the Pages app and local development: a comma-separated list of exact origins (see `parseAllowedOrigins`). Unset: none. */
  ALLOWED_ORIGINS?: string;
}

export interface ProxyOptions {
  /** The `fetch` that reaches the upstream; defaults to the global one. */
  fetch?: typeof fetch;
  upstreams?: readonly Upstream[];
  timeoutMs?: number;
  /** Extra origins that may use the proxy, already checked (`parseAllowedOrigins`); added to `env.ALLOWED_ORIGINS`. */
  allowedOrigins?: readonly string[];
  /**
   * Whether a request without an `Origin` header counts as the page's own when the browser marks it
   * `Sec-Fetch-Site: same-origin` (a page whose web server forwards a path to the proxy). Off by default: without an
   * origin the request gets 403. Only for a proxy that browsers reach through that web server (see
   * `docs/decisions/proxy-same-origin.md`).
   */
  sameOrigin?: boolean;
  /** The key the rate limit counts by, per request; defaults to Cloudflare's `cf-connecting-ip`. */
  clientKey?: (request: Request) => string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
/** The only response header passed on from the upstream. */
const PASSED_RESPONSE_HEADERS = ["content-type"];
/** Sent upstream instead of the browser's user agent; names the tool, not the visitor. */
const USER_AGENT = "job-radar-proxy";

/** Headers on every answer: nothing may be stored by a cache on the way, and the type is not guessed. */
function baseHeaders(): Headers {
  return new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "Origin" });
}

/** CORS headers for an allowed origin; the browser reads only what they allow. */
function withCors(headers: Headers, origin: string): Headers {
  headers.set("access-control-allow-origin", origin);
  return headers;
}

/** A short plain-text answer. It never repeats the request's URL, headers or key. */
function answer(status: number, text: string, origin?: string, extra: Record<string, string> = {}): Response {
  const headers = baseHeaders();
  headers.set("content-type", "text/plain; charset=utf-8");
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(text, { status, headers: origin ? withCors(headers, origin) : headers });
}

/** The header names a preflight asks for, in lower case. */
function requestedHeaders(request: Request): string[] {
  const list = request.headers.get("access-control-request-headers") ?? "";
  return list
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

/** The preflight before a GET with a custom header (such as `X-API-Key`). Answered here; the upstream never sees it. */
function preflight(request: Request, origin: string, upstream: Upstream): Response {
  const method = request.headers.get("access-control-request-method");
  const headers = requestedHeaders(request);
  if (method !== "GET" || !headers.every((name) => upstream.headers.includes(name))) return answer(403, "Not allowed", origin);
  const response = withCors(baseHeaders(), origin);
  response.set("access-control-allow-methods", "GET");
  if (upstream.headers.length > 0) response.set("access-control-allow-headers", upstream.headers.join(", "));
  response.set("access-control-max-age", "600");
  return new Response(null, { status: 204, headers: response });
}

/** The headers sent upstream: the upstream's allowlisted ones from the browser, nothing else (no cookies, no client address). */
function upstreamHeaders(request: Request, upstream: Upstream): Headers {
  const headers = new Headers({ accept: "application/json", "user-agent": USER_AGENT });
  for (const name of upstream.headers) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

/**
 * Handles one request to the proxy. Only GET (and the CORS preflight before it) from the Pages origin, a local
 * development server or an origin the deployment names (or, with `sameOrigin`, from the page that serves the
 * proxy itself), only to an allowlisted host and API path, and only within the rate limit. The upstream's
 * answer streams through with its status and content type; the proxy follows no redirects, keeps nothing (no cache,
 * no log) and never puts the request's URL, headers or key into an answer.
 */
export async function handleProxyRequest(request: Request, env: ProxyEnv, options: ProxyOptions = {}): Promise<Response> {
  const sent = request.headers.get("origin");
  // The origin that gets CORS headers: none for a page's own request (the browser applies no CORS to it).
  let origin: string | undefined;
  if (sent === null) {
    if (!options.sameOrigin || request.headers.get("sec-fetch-site") !== "same-origin") return answer(403, "Origin not allowed");
  } else if (isAllowedOrigin(sent, [...(options.allowedOrigins ?? []), ...parseAllowedOrigins(env.ALLOWED_ORIGINS).origins])) {
    origin = sent;
  } else {
    return answer(403, "Origin not allowed");
  }
  // A preflight is a cross-origin matter; a same-origin page never sends one.
  if (request.method !== "GET" && !(request.method === "OPTIONS" && origin !== undefined)) return answer(405, "Only GET", origin, { allow: "GET, OPTIONS" });
  const target = targetOf(new URL(request.url), options.upstreams ?? UPSTREAMS);
  if (!target) return answer(403, "Target not allowed", origin);
  if (request.method === "OPTIONS" && origin !== undefined) return preflight(request, origin, target.upstream);

  // Without its rate limiter the proxy would be open to bulk use, so it refuses to forward.
  if (!env.RATE_LIMITER) return answer(503, "Rate limiter not configured", origin);
  const { success } = await env.RATE_LIMITER.limit({ key: options.clientKey?.(request) ?? request.headers.get("cf-connecting-ip") ?? "unknown" });
  if (!success) return answer(429, "Too many requests", origin, { "retry-after": "60" });

  // `cache: "no-store"` keeps the answer out of Cloudflare's cache (Workers, compatibility date 2024-11-11 or later);
  // Node's `RequestInit` type does not list it.
  const init: RequestInit & { cache: "no-store" } = {
    method: "GET",
    headers: upstreamHeaders(request, target.upstream),
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  };
  let upstream: Response;
  try {
    upstream = await (options.fetch ?? globalThis.fetch)(target.url, init);
  } catch {
    return answer(502, "Upstream not reachable", origin);
  }
  // A redirect could lead off the allowlist; it is not followed and not passed on.
  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    return answer(502, "Upstream redirected", origin);
  }
  const headers = origin === undefined ? baseHeaders() : withCors(baseHeaders(), origin);
  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
