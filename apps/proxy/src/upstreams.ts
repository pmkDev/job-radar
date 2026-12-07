/** An API the proxy forwards to: one host, the paths of its API, and the request headers it may pass on. */
export interface Upstream {
  host: string;
  /** The URL paths the proxy forwards, checked after the URL is normalized (no `..` segments). */
  paths: readonly RegExp[];
  /** Request headers passed on unchanged, in lower case; every other header of the browser is dropped. */
  headers: readonly string[];
}

/**
 * The allowlist. The Bundesagentur's Jobsuche API sends no CORS headers; the proxy forwards its search
 * (`/pc/v6/jobs`) and job detail (`/pc/v4/jobdetails/<Base64 reference number>`) requests and their
 * `X-API-Key` header. A further source is one more entry here.
 */
export const UPSTREAMS: readonly Upstream[] = [
  {
    host: "rest.arbeitsagentur.de",
    paths: [/^\/jobboerse\/jobsuche-service\/pc\/v6\/jobs$/, /^\/jobboerse\/jobsuche-service\/pc\/v4\/jobdetails\/[A-Za-z0-9+/=]+$/],
    headers: ["x-api-key"],
  },
];

/** Where a proxy request goes: the upstream and the URL on it. */
export interface Target {
  upstream: Upstream;
  url: URL;
}

/**
 * The target of a proxy URL of the form `<proxy>/<host>/<path>?<query>`, or undefined unless the host is on the
 * allowlist and the path is one of its API paths. The target URL is always https on the default port, without
 * user info, on exactly the allowlisted host.
 */
export function targetOf(proxyUrl: URL, upstreams: readonly Upstream[] = UPSTREAMS): Target | undefined {
  const match = /^\/([^/]+)(\/.*)$/.exec(proxyUrl.pathname);
  if (!match) return undefined;
  const [, host = "", path = ""] = match;
  const upstream = upstreams.find((entry) => entry.host === host.toLowerCase());
  if (!upstream) return undefined;
  const url = URL.parse(`https://${upstream.host}${path}${proxyUrl.search}`);
  if (!url || url.protocol !== "https:" || url.host !== upstream.host || url.username !== "" || url.password !== "") return undefined;
  if (!upstream.paths.some((pattern) => pattern.test(url.pathname))) return undefined;
  return { upstream, url };
}
