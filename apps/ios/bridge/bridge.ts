import {
  JobRadarError,
  runSources,
  type JobSummary,
  type RunConfig,
  type SourceError,
  type SourcePlugin,
  type SourceState,
  type SourceStatus,
  type Transport,
  type TransportRequest,
  type TransportResponse,
  type WorkModel,
} from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";

/**
 * The JavaScript side of the iOS app's bridge. The build bundles this module with the browser entry points of
 * `@job-radar/core` and `@job-radar/sources` into one script for JavaScriptCore (see `vite.config.ts`). It exposes one
 * call: load the jobs of some sources for some companies. Everything crosses the bridge as JSON text, so the native
 * side only passes strings; JavaScriptCore has no `fetch`, so the native side passes one in.
 */

/** One company to load, as in the web app's company list. */
export interface BridgeCompany {
  system: string;
  slug: string;
  name?: string;
}

/** What the app asks for: the ids of the sources to run and the companies of the board sources. */
export interface BridgeRequest {
  sources: string[];
  companies: BridgeCompany[];
}

/** One job, normalized: what the app's list shows and what it opens. */
export interface BridgePosting {
  id: string;
  source: string;
  company: string;
  title: string;
  locations: string[];
  workModel: WorkModel;
  remote: boolean;
  /** `YYYY-MM-DD`. */
  postedOn?: string;
  /** The original posting; left out unless it is an http or https URL. */
  url?: string;
}

/** How one source did: the state, how many jobs it returned and why it failed. */
export interface BridgeStatus {
  source: string;
  label: string;
  state: SourceState;
  jobs: number;
  errors: SourceError[];
  note?: string;
}

export interface BridgeResult {
  postings: BridgePosting[];
  statuses: BridgeStatus[];
}

/**
 * The native HTTP call the app passes in (backed by `URLSession`). It gets a request as JSON text
 * (`{ url, method, headers, body?, timeoutMs? }`) and calls `done` once: with a failure message when the request could
 * not be sent, or with `null` and the answer as JSON text (`{ status, headers, text, bytes }`, any status).
 */
export type NativeFetch = (request: string, done: (failure: string | null, response?: string) => void) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new JobRadarError("INVALID_OPTION", `The ${what} is not JSON`);
  }
}

function company(value: unknown): BridgeCompany {
  if (!isRecord(value) || typeof value.system !== "string" || typeof value.slug !== "string" || (value.name !== undefined && typeof value.name !== "string")) {
    throw new JobRadarError("INVALID_OPTION", "Each company needs a system and a slug");
  }
  return { system: value.system, slug: value.slug, ...(typeof value.name === "string" ? { name: value.name } : {}) };
}

/** Reads the app's request; anything else is an `INVALID_OPTION` error. */
export function parseRequest(text: string): BridgeRequest {
  const value = parseJson(text, "request");
  if (!isRecord(value) || !Array.isArray(value.sources) || !value.sources.every((id) => typeof id === "string") || !Array.isArray(value.companies)) {
    throw new JobRadarError("INVALID_OPTION", "The request needs a list of source ids and a list of companies");
  }
  return { sources: value.sources as string[], companies: value.companies.map(company) };
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, text]) => (typeof text === "string" ? [[name.toLowerCase(), text]] : [])));
}

function transportResponse(text: string): TransportResponse {
  const value = parseJson(text, "native answer");
  if (!isRecord(value) || typeof value.status !== "number" || typeof value.text !== "string") {
    throw new JobRadarError("NETWORK", "The native answer has no status or text");
  }
  return {
    status: value.status,
    text: value.text,
    headers: stringRecord(value.headers),
    bytes: typeof value.bytes === "number" ? value.bytes : value.text.length,
  };
}

/** The runner's transport over the native call. A failed call is a `NETWORK` error, as with `fetch`. */
export function nativeTransport(nativeFetch: NativeFetch): Transport {
  return (request: TransportRequest) =>
    new Promise<TransportResponse>((resolve, reject) => {
      const { url, method, headers, body, timeoutMs } = request;
      const sent = JSON.stringify({ url, method, headers, ...(body === undefined ? {} : { body }), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
      nativeFetch(sent, (failure, response) => {
        if (failure !== null) {
          reject(new JobRadarError("NETWORK", `Could not reach ${URL.parse(url)?.host ?? url}: ${failure}`));
          return;
        }
        try {
          resolve(transportResponse(response ?? ""));
        } catch (error) {
          reject(error);
        }
      });
    });
}

/** A source the app can run without setup: no key needed. */
function keyless(plugin: SourcePlugin): boolean {
  return plugin.credentials.every(({ required }) => !required);
}

function runConfig(companies: readonly BridgeCompany[]): RunConfig {
  // A map, so that an id such as "__proto__" stays a plain key.
  const config = new Map<string, { slug: string; name?: string }[]>();
  for (const { system, slug, name } of companies) {
    const list = config.get(system) ?? config.set(system, []).get(system) ?? [];
    list.push({ slug, ...(name === undefined ? {} : { name }) });
  }
  return Object.fromEntries([...config].map(([system, list]) => [system, { companies: list }]));
}

function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

function posting(job: JobSummary): BridgePosting {
  return {
    id: job.id,
    source: job.source,
    company: job.company,
    title: job.title,
    locations: job.locations,
    workModel: job.workModel,
    remote: job.remote,
    ...(job.postedOn === undefined ? {} : { postedOn: job.postedOn }),
    ...(isWebUrl(job.url) ? { url: job.url } : {}),
  };
}

function bridgeStatus({ source, label, state, jobs, errors, note }: SourceStatus): BridgeStatus {
  return { source, label, state, jobs, errors, ...(note === undefined ? {} : { note }) };
}

/**
 * Loads the jobs of the requested keyless sources for the requested companies and returns the normalized postings and
 * one status per source, as JSON text. An unknown source or one that needs a key is an error; a source that fails
 * while loading is not, its status says why.
 */
export async function loadJobs(request: string, nativeFetch: NativeFetch): Promise<string> {
  const { sources, companies } = parseRequest(request);
  const plugins = sources.map((id) => {
    const plugin = defaultPlugins.find((candidate) => candidate.id === id);
    if (!plugin) throw new JobRadarError("UNKNOWN_SOURCE", `Unknown source: ${id}`);
    if (!keyless(plugin)) throw new JobRadarError("INVALID_CONFIG", `${plugin.label} needs a key, which the app cannot set yet`);
    return plugin;
  });
  const result = await runSources(plugins, runConfig(companies), nativeTransport(nativeFetch));
  const answer: BridgeResult = { postings: result.jobs.map(posting), statuses: result.sources.map(bridgeStatus) };
  return JSON.stringify(answer);
}
