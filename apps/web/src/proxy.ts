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

/**
 * The proxy's base URL from the build configuration, or undefined when it is unset or unusable: https, or http on
 * a local development address only, without user info, query or fragment.
 */
export function proxyUrlOf(value: unknown): URL | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const url = URL.parse(value.trim());
  if (!url || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return undefined;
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
