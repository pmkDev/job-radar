import { aiEndpointOrigins, BROWSER_MODEL_ORIGINS, FIXED_AI_ORIGINS, type JobSummary, type SourcePlugin } from "@job-radar/core";
import { isProxyPath, proxyUrlOf } from "./proxy.js";
import { runsInBrowser } from "./radar.js";

/** A company slug no real board has; a host that holds it belongs to the company, so any other company's host is allowed too. */
const PROBE_SLUG = "job-radar-probe-company";

/** Every address the plugin calls for a company on its board: the listing (fallbacks included) and a job's full text. */
function addressesOf(plugin: SourcePlugin): string[] {
  const credentials = Object.fromEntries(plugin.credentials.map(({ id }) => [id, "placeholder"]));
  const config = { companies: [{ slug: PROBE_SLUG }], searchTerms: ["probe"], credentials };
  const job: JobSummary = {
    id: `${plugin.id}:1`,
    source: plugin.id,
    company: PROBE_SLUG,
    title: "Probe",
    locations: [],
    workModel: "unknown",
    remote: false,
    url: "https://probe.invalid/1",
    board: PROBE_SLUG,
  };
  const listing = plugin.requests(config).flatMap(({ url, fallbacks = [] }) => [url, ...fallbacks]);
  return [...listing, ...(plugin.descriptionRequest ? [plugin.descriptionRequest(job, config).url] : [])];
}

/** The origin of an address, or `https://*.<rest>` where the host is a company's own subdomain. */
function connectSourceOf(address: string): string {
  const { protocol, host } = new URL(address);
  const own = `${PROBE_SLUG}.`;
  return host.startsWith(own) ? `${protocol}//*.${host.slice(own.length)}` : `${protocol}//${host}`;
}

export interface PolicyOptions {
  /** The sources of the build; a source the browser cannot call adds no host. */
  plugins: readonly SourcePlugin[];
  /** The proxy's address from the build configuration; the sources it forwards are reached through it only. */
  proxyUrl?: unknown;
  /**
   * The AI endpoints of a self-hosted build (`VITE_JOB_RADAR_AI_ENDPOINTS`), as checked endpoints (see
   * `parseAiEndpointList`). Their origins are added to the policy; none by default, so the policy stays as it is.
   */
  aiEndpoints?: readonly string[];
}

/**
 * The page's Content Security Policy. Scripts come from the page itself only. The page may connect to the hosts of the
 * sources that run in the browser, to the proxy of the build, to the fixed AI providers, to Ollama on this machine and to
 * the host of the browser model's weights. The source hosts come from the plugins' own requests, the AI hosts from the
 * adapters' constants and the model host from the pin of the model, so adding a source or a provider cannot leave a host
 * out of the policy. A freely chosen AI endpoint is not part of it: a policy that is fixed when the page is built
 * cannot admit an address chosen later. A self-hosted build names its extra endpoints when it is built (`aiEndpoints`).
 */
export function contentSecurityPolicy({ plugins, proxyUrl, aiEndpoints = [] }: PolicyOptions): string {
  const sources = plugins.filter(runsInBrowser).flatMap(addressesOf).map(connectSourceOf);
  // A path names the page's own origin, which `'self'` admits; the page's address is not known when it is built.
  const proxy = isProxyPath(proxyUrl) ? "'self'" : proxyUrlOf(proxyUrl, undefined)?.origin;
  const connect = [...new Set([...sources, ...(proxy ? [proxy] : []), ...FIXED_AI_ORIGINS, ...aiEndpointOrigins(aiEndpoints), ...BROWSER_MODEL_ORIGINS])];
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}
