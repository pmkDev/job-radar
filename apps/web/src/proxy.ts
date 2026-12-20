import type { SourcePlugin, Transport } from "@job-radar/core";

/**
 * The sources the job-radar proxy (`apps/proxy`) forwards, by source id, with their API host. It must match the
 * proxy's allowlist; the proxy refuses every other host.
 */
const PROXIED_HOSTS: ReadonlyMap<string, string> = new Map([["ba", "rest.arbeitsagentur.de"]]);

/** Whether the proxy forwards the source's requests. */
export function isProxied(plugin: SourcePlugin): boolean {
  return PROXIED_HOSTS.has(plugin.id);
}

/** The origin of an address that is only a path; it never appears in a result. */
const PATH_BASE = "http://path.invalid";

/**
 * Whether the build configuration names the proxy by a root-relative path (`/proxy`), which is the same origin as
 * the page (a self-hosted page whose web server forwards that path to the proxy). The path has no query, no fragment,
 * no `//` or `..` and no backslash, so it cannot name another host.
 */
export function isProxyPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
  const url = URL.parse(path, PATH_BASE);
  return url !== null && url.origin === PATH_BASE && url.search === "" && url.hash === "" && url.pathname === path && !path.includes("?") && !path.includes("#");
}

/**
 * The proxy's base URL from the build configuration, or undefined when it is unset or unusable: https, or http on
 * a local development address only, without user info, query or fragment. A root-relative path (`/proxy`) is
 * resolved against `pageOrigin` (the page's own origin, by default) and then has to pass the same check.
 */
export function proxyUrlOf(value: unknown, pageOrigin: string | undefined = globalThis.location?.origin): URL | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const text = value.trim();
  if (isProxyPath(text)) {
    if (pageOrigin === undefined) return undefined;
    const base = URL.parse(pageOrigin);
    if (!base || base.origin !== pageOrigin) return undefined;
    return checked(new URL(text, base));
  }
  const url = URL.parse(text);
  return url ? checked(url) : undefined;
}

function checked(url: URL): URL | undefined {
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return undefined;
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  return url.protocol === "https:" || local ? url : undefined;
}

/**
 * Sends the requests of the proxied sources through the proxy (`<proxy>/<host>/<path>?<query>`) and every other
 * request unchanged. Method, headers (an API key included) and body stay as they are; the proxy passes on the key
 * header and keeps nothing.
 */
export function proxiedTransport(transport: Transport, proxyUrl: URL): Transport {
  const hosts = new Set(PROXIED_HOSTS.values());
  const base = proxyUrl.href.replace(/\/+$/, "");
  return (request) => {
    const url = URL.parse(request.url);
    if (!url || url.protocol !== "https:" || !hosts.has(url.host)) return transport(request);
    return transport({ ...request, url: `${base}/${url.host}${url.pathname}${url.search}` });
  };
}
