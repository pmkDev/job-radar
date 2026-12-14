import {
  JobRadarError,
  loadDescriptionWith,
  runSources,
  WORK_MODELS,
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
import { defaultPlugins, starterCompanies } from "@job-radar/sources";

/**
 * The JavaScript side of the iOS app's bridge. The build bundles this module with the browser entry points of
 * `@job-radar/core` and `@job-radar/sources` into one script for JavaScriptCore (see `vite.config.ts`). It exposes two
 * calls: load the jobs of some sources for some companies, and load the full text of one of them. Everything crosses
 * the bridge as JSON text, so the native side only passes strings; JavaScriptCore has no `fetch`, so the native side
 * passes one in.
 */

/** One company to load, as in the web app's company list. */
export interface BridgeCompany {
  system: string;
  slug: string;
  name?: string;
}

/**
 * What the app asks for: the ids of the sources to run and the companies of the board sources. Without `sources`, the
 * sources that run natively by default run (see `runsNativelyByDefault`); without `companies`, the core's starter list.
 */
export interface BridgeRequest {
  sources?: string[];
  companies?: BridgeCompany[];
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
  /** The board (company slug or host) the job came from, for sources that need it to load the full text. */
  board?: string;
  /** Changes when the source changes the posting. */
  changeStamp?: string;
}

/** The full text of one posting. */
export interface BridgeDescription {
  text: string;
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

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}

/** Reads the app's request; anything else is an `INVALID_OPTION` error. */
export function parseRequest(text: string): BridgeRequest {
  const value = parseJson(text, "request");
  if (!isRecord(value) || (value.sources !== undefined && !isStringList(value.sources)) || (value.companies !== undefined && !Array.isArray(value.companies))) {
    throw new JobRadarError("INVALID_OPTION", "The request's sources must be a list of source ids and its companies a list of companies");
  }
  return {
    ...(value.sources === undefined ? {} : { sources: value.sources }),
    ...(value.companies === undefined ? {} : { companies: value.companies.map(company) }),
  };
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

/**
 * Why a source does not run when the app asks for the default sources, or undefined when it runs. The rule follows the
 * plugin's metadata, as the web app and the CLI do: official sources run, unofficial ones stay off until a user turns
 * them on. Native requests are not bound by CORS, so a source that a browser cannot call runs here too; a source that
 * needs a key does not, since the app cannot store keys yet.
 */
function whyNotByDefault(plugin: SourcePlugin): string | undefined {
  if (!keyless(plugin)) return "Needs an API key, which the app cannot store yet";
  if (!plugin.official) return "Unofficial source, off by default";
  return undefined;
}

function skippedStatus(plugin: SourcePlugin, note: string): BridgeStatus {
  return { source: plugin.id, label: plugin.label, state: "skipped", jobs: 0, errors: [], note };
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
    ...(job.board === undefined ? {} : { board: job.board }),
    ...(job.changeStamp === undefined ? {} : { changeStamp: job.changeStamp }),
  };
}

function bridgeStatus({ source, label, state, jobs, errors, note }: SourceStatus): BridgeStatus {
  return { source, label, state, jobs, errors, ...(note === undefined ? {} : { note }) };
}

/** The keyless plugin with this id; an unknown source or one that needs a key is an error. */
function keylessPlugin(id: string): SourcePlugin {
  const plugin = defaultPlugins.find((candidate) => candidate.id === id);
  if (!plugin) throw new JobRadarError("UNKNOWN_SOURCE", `Unknown source: ${id}`);
  if (!keyless(plugin)) throw new JobRadarError("INVALID_CONFIG", `${plugin.label} needs a key, which the app cannot set yet`);
  return plugin;
}

function requestedPlugins(ids: readonly string[]): SourcePlugin[] {
  return ids.map(keylessPlugin);
}

/**
 * Loads the jobs of the requested keyless sources for the requested companies and returns the normalized postings and
 * one status per source, as JSON text. An unknown source or one that needs a key is an error; a source that fails
 * while loading is not, its status says why. Without a list of sources, the default ones run and every other source
 * gets a skipped status that says why it did not run, in the order of the plugins.
 */
export async function loadJobs(request: string, nativeFetch: NativeFetch): Promise<string> {
  const { sources, companies = starterCompanies } = parseRequest(request);
  const plugins = sources === undefined ? defaultPlugins.filter((plugin) => whyNotByDefault(plugin) === undefined) : requestedPlugins(sources);
  const result = await runSources(plugins, runConfig(companies), nativeTransport(nativeFetch));
  const ran = new Map(result.sources.map((status) => [status.source, bridgeStatus(status)]));
  const statuses =
    sources === undefined
      ? defaultPlugins.map((plugin) => ran.get(plugin.id) ?? skippedStatus(plugin, whyNotByDefault(plugin) ?? "Did not run"))
      : [...ran.values()];
  const answer: BridgeResult = { postings: result.jobs.map(posting), statuses };
  return JSON.stringify(answer);
}

function optionalString(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  if (field !== undefined && typeof field !== "string") throw new JobRadarError("INVALID_OPTION", `The posting's ${key} must be text`);
  return field;
}

function isWorkModel(value: unknown): value is WorkModel {
  return typeof value === "string" && (WORK_MODELS as readonly string[]).includes(value);
}

/**
 * Reads a posting as `loadJobs` returned it, back into the job the core loads the full text of. Anything else is an
 * `INVALID_OPTION` error. A posting without a web URL had one the app could not open; the sources do not need it.
 */
export function parsePosting(text: string): JobSummary {
  const value = parseJson(text, "posting");
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.source !== "string" || typeof value.company !== "string" || typeof value.title !== "string") {
    throw new JobRadarError("INVALID_OPTION", "The posting needs an id, a source, a company and a title");
  }
  const locations = value.locations ?? [];
  if (!isStringList(locations)) throw new JobRadarError("INVALID_OPTION", "The posting's locations must be a list of texts");
  const postedOn = optionalString(value, "postedOn");
  const board = optionalString(value, "board");
  const changeStamp = optionalString(value, "changeStamp");
  return {
    id: value.id,
    source: value.source,
    company: value.company,
    title: value.title,
    locations,
    workModel: isWorkModel(value.workModel) ? value.workModel : "unknown",
    remote: value.remote === true,
    url: optionalString(value, "url") ?? "",
    ...(postedOn === undefined ? {} : { postedOn }),
    ...(board === undefined ? {} : { board }),
    ...(changeStamp === undefined ? {} : { changeStamp }),
  };
}

/**
 * Loads the full text of a posting that `loadJobs` returned (sent back as JSON text) through its source, and returns
 * it as JSON text (`{ text }`). Some sources load it with a request of its own, others from their listing again. An
 * unknown source or one that needs a key is an error, and so is a posting the source no longer has
 * (`POSTING_NOT_FOUND`) or a request that fails.
 */
export async function loadDescription(posting: string, nativeFetch: NativeFetch): Promise<string> {
  const job = parsePosting(posting);
  const plugin = keylessPlugin(job.source);
  const text = await loadDescriptionWith(job, { plugins: [plugin], transport: nativeTransport(nativeFetch) });
  const answer: BridgeDescription = { text };
  return JSON.stringify(answer);
}
