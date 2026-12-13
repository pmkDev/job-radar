import {
  cacheKey,
  DEFAULT_FRESHNESS_MS,
  descriptionKey,
  parseDescriptionEntry,
  serializeDescription,
  guardedStore,
  parseEntry,
  pruneExpired,
  serializeEntry,
  storedRequest,
  type CacheEntry,
  type CacheMode,
  type CacheOptions,
  type CacheStore,
} from "./cache.js";
import { dataQuality, type DataQuality } from "./data-quality.js";
import { companyIdentity } from "./company-identity.js";
import { dedupeJobs } from "./dedupe.js";
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";
import { credentialValues, redactingStore, withoutSecrets } from "./secrets.js";
import type { CompanyRef, SourceConfig, SourcePlugin, SourceRequest, SourceSettings } from "./plugin.js";
import type { JobSummary } from "./posting.js";
import { inRegion, type RegionDefinition } from "./regions.js";
import { matchesRole, ROLE_PRESETS, type RolePreset } from "./roles.js";
import { earliestDate, resolveSettings } from "./settings.js";
import { foldText } from "./text.js";
import type { Transport, TransportResponse, Validators } from "./transport.js";

/** No request chain follows more pages than this, whatever the source says. */
export const DEFAULT_MAX_PAGES = 50;
const DEFAULT_CONCURRENCY = 8;

/** What the user configured, by plugin id. A plugin without an entry gets an empty configuration. */
export type RunConfig = Readonly<Record<string, SourceConfig>>;

export interface RunOptions {
  /** Hard limit of pages per request chain, for every source; a source's own page limit stays below it. */
  maxPages?: number;
  /** Requests in flight at the same time, across all sources. */
  concurrency?: number;
  /** Without it, every page is loaded from the source. Storage errors turn the cache off, never fail a run. */
  cache?: CacheOptions;
  /** Jobs outside the region are left out, from every source. Without it, no region filter applies. */
  region?: RegionDefinition;
  /**
   * Jobs of aggregators whose title names none of these roles are left out; boards are never
   * filtered by role. Defaults to the generic presets; `false` turns the filter off.
   */
  roles?: readonly RolePreset[] | false;
  /** Removes jobs that several sources list (see `dedupeJobs`). On by default. */
  dedupe?: boolean;
  /** The clock for the age filter, in milliseconds; defaults to the cache's clock, then `Date.now`. */
  now?: () => number;
}

export type SourceState = "ok" | "partial" | "error" | "skipped";

export interface SourceError {
  /** The request's label (for example the company slug), or its URL. */
  target: string;
  code: JobRadarErrorCode;
  message: string;
}

/**
 * Where a page's jobs came from. `cache`: the cache, within the freshness window. `unchanged`: the
 * cache, after the source answered that nothing changed. `loaded`: the source. `old`: the cache,
 * because the source could not be asked or answered with an error.
 */
export type PageOrigin = "cache" | "unchanged" | "loaded" | "old";

export interface SourceStatus {
  source: string;
  label: string;
  kind: SourcePlugin["kind"];
  /** `partial`: some requests failed but pages loaded or came from the cache; `error`: nothing loaded. */
  state: SourceState;
  /** Jobs of this source in the result, after the filters and de-duplication. */
  jobs: number;
  /** HTTP requests sent, fallbacks included. */
  requests: number;
  /** Pages by origin. */
  pages: Record<PageOrigin, number>;
  /** Milliseconds since the oldest page in the result was loaded or confirmed; set when a page came from the cache. */
  cacheAgeMs?: number;
  /** Bytes the transport received for this source. */
  bytes: number;
  /** Items in the responses that the plugin could not read and left out. */
  dropped: number;
  /** Jobs left out of the result, by reason; only the reasons that applied. */
  filtered?: { age?: number; region?: number; role?: number; duplicates?: number };
  errors: SourceError[];
  /** Why the source was skipped, or that a request chain hit the page limit. */
  note?: string;
  /**
   * Board sources only: the jobs each company has open as the source listed them, before the age, region and role filters (which
   * shape the view, not the board), counted per `companyIdentity`. A configured company with no listed job counts zero. See `openPositionCounts`.
   */
  openPositions?: { company: string; open: number }[];
  /** Shares of the source's jobs without location, date and text; left out when the source has no jobs. */
  quality?: DataQuality;
}

export interface RunResult {
  sources: SourceStatus[];
  jobs: JobSummary[];
}

/** One page of a request chain: its jobs, where they came from and the request for the next page. */
export interface LoadedPage {
  jobs: JobSummary[];
  /** Items the plugin could not read and left out. */
  dropped: number;
  /** The decoded body; undefined unless the page was loaded from the source. */
  body: unknown;
  page: number;
  next: SourceRequest | undefined;
  origin: PageOrigin;
  /** When the source last sent or confirmed the page, in milliseconds. */
  fetchedAt: number;
  /** Bytes the transport received for the page. */
  bytes: number;
  /** For origin `old`: why the source could not be used. */
  error?: JobRadarError;
}

/** The cache as one source uses it. */
export interface PageCache {
  store: CacheStore;
  mode: CacheMode;
  freshnessMs: number;
  now: () => number;
}

export interface LoadOptions {
  maxPages: number;
  cache?: PageCache | undefined;
  /**
   * `window`: asks the source even within the freshness window, with the stored validators, so that
   * a page can come back as `unchanged`. `entries`: loads every page from the source without
   * validators, so that its body is available, and still stores it.
   */
  ignore?: "window" | "entries";
}

function asJobRadarError(error: unknown): JobRadarError {
  if (error instanceof JobRadarError) return error;
  return new JobRadarError("UNEXPECTED_RESPONSE", String(error));
}

/**
 * Calls the plugin's own code. An error that is not already a `JobRadarError` is a bug in the
 * plugin and becomes `PLUGIN_ERROR`, so that it does not look like an odd response from the source.
 */
export function callPlugin<T>(plugin: SourcePlugin, call: () => T): T {
  try {
    return call();
  } catch (error) {
    if (error instanceof JobRadarError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new JobRadarError("PLUGIN_ERROR", `Plugin ${plugin.id} failed: ${message}`, { cause: error });
  }
}

/** The requests a plugin builds for `config`; a result that is not a list is a plugin bug. */
export function requestsOf(plugin: SourcePlugin, config: SourceConfig): readonly SourceRequest[] {
  const requests = plugin.requests(config);
  if (!Array.isArray(requests)) throw new TypeError("requests did not return a list");
  return requests;
}

/**
 * The requests for `config`. When the plugin refuses the list because of one company (it throws),
 * the companies are tried one by one, so that the others still run; the refused ones come back as
 * errors that name the company.
 */
function requestsPerCompany(plugin: SourcePlugin, config: SourceConfig): { requests: SourceRequest[]; errors: SourceError[] } {
  const requests: SourceRequest[] = [];
  const errors: SourceError[] = [];
  for (const company of config.companies ?? []) {
    try {
      requests.push(...callPlugin(plugin, () => requestsOf(plugin, { ...config, companies: [company] })));
    } catch (error) {
      const { code, message } = asJobRadarError(error);
      errors.push({ target: company.slug, code, message });
    }
  }
  return { requests, errors };
}

/** The host of `url` for messages, or `url` itself when it does not parse. */
function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/** How `send` treats a request: validators for a conditional request, the URL to try first, and the error for a 404. */
interface SendOptions {
  /** With validators, a 304 answer counts as success. */
  validators?: Validators | undefined;
  /** Tried first when it is the request's URL or one of its fallbacks. */
  preferredUrl?: string | undefined;
  /** The error for a 404 after every URL; defaults to `BOARD_NOT_FOUND` for boards and `NETWORK` otherwise. */
  notFound?: () => JobRadarError;
}

/** Sends a request, trying its fallback URLs while the answer is 404. */
async function send(
  plugin: SourcePlugin,
  request: SourceRequest,
  transport: Transport,
  { validators, preferredUrl, notFound }: SendOptions = {},
): Promise<{ response: TransportResponse; url: string }> {
  const listed = [request.url, ...(request.fallbacks ?? [])];
  const urls = preferredUrl && listed.includes(preferredUrl) ? [preferredUrl, ...listed.filter((url) => url !== preferredUrl)] : listed;
  let status = 0;
  for (const url of urls) {
    let response: TransportResponse;
    try {
      response = await transport({
        url,
        method: request.method ?? "GET",
        headers: request.headers ?? {},
        ...(request.body === undefined ? {} : { body: request.body }),
        ...(validators ? { validators } : {}),
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("NETWORK", `Could not reach ${hostOf(url)}: ${String(error)}`);
    }
    if (isSuccess(response.status) || (validators && response.status === 304)) return { response, url };
    status = response.status;
    if (status !== 404) break;
  }
  if (status === 404 && notFound) throw notFound();
  if (status === 404 && plugin.kind === "board") {
    throw new JobRadarError("BOARD_NOT_FOUND", `No ${plugin.label} job board for "${request.label ?? request.url}"`);
  }
  if (status === 401) {
    throw new JobRadarError("UNAUTHORIZED", `${plugin.label} answered with HTTP 401: it requires a token or key that is missing or not accepted`);
  }
  throw new JobRadarError("NETWORK", `${plugin.label} answered with HTTP ${status}`);
}

/** Decodes a response body by the plugin's format. */
function decode(plugin: SourcePlugin, request: SourceRequest, text: string): unknown {
  if (plugin.format === "xml") return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `Response from ${hostOf(request.url)} is not JSON`);
  }
}

/** Sends a request without cache and decodes the body by the plugin's format; `notFound` is the error for a 404. */
export async function loadBody(
  plugin: SourcePlugin,
  request: SourceRequest,
  transport: Transport,
  notFound: () => JobRadarError,
): Promise<unknown> {
  const { response } = await send(plugin, request, transport, { notFound });
  return decode(plugin, request, response.text);
}

/**
 * Keeps the full texts of a run's jobs in the description cache, for a plugin whose listing holds
 * them. Only jobs of the result get an entry, so a large feed does not fill the cache with texts
 * nobody reads. Best effort: a job whose text the plugin cannot read is left out here and reports
 * its error when its text is asked for.
 */
export async function keepDescriptions(plugin: SourcePlugin, listings: readonly LoadedPage[], kept: ReadonlySet<string>, cache: PageCache) {
  if (plugin.descriptionRequest || !plugin.parseDescription) return;
  const parse = plugin.parseDescription;
  // One write after another, so that a large board does not open a file per job at once.
  for (const { body, jobs, fetchedAt: now } of listings) {
    for (const job of jobs) {
      if (kept.has(job.id)) await keepDescription(parse, body, job, cache, now);
    }
  }
}

async function keepDescription(parse: NonNullable<SourcePlugin["parseDescription"]>, body: unknown, job: JobSummary, cache: PageCache, now: number) {
  let text: string | undefined;
  try {
    text = parse(body, job);
  } catch {
    return;
  }
  if (typeof text !== "string") return;
  const entry = { fetchedAt: now, ...(job.changeStamp === undefined ? {} : { changeStamp: job.changeStamp }), text };
  await cache.store.set(descriptionKey(job), serializeDescription(entry));
}

/**
 * After the source confirmed a listing, restarts the clock of the full texts that came with it, so
 * that a board that does not change never has its texts loaded again.
 */
async function confirmDescriptions(plugin: SourcePlugin, jobs: readonly JobSummary[], cache: PageCache, now: number) {
  if (plugin.descriptionRequest || !plugin.parseDescription) return;
  for (const job of jobs) {
    const key = descriptionKey(job);
    const entry = parseDescriptionEntry(await cache.store.get(key));
    if (entry && entry.changeStamp === job.changeStamp) await cache.store.set(key, serializeDescription({ ...entry, fetchedAt: now }));
  }
}

/** A page served from a cache entry. The follow-up request gets the current request's headers back. */
function fromEntry(entry: CacheEntry, request: SourceRequest, page: number, origin: PageOrigin): LoadedPage {
  const next = entry.next && (request.headers ? { ...entry.next, headers: request.headers } : entry.next);
  // The key names a company by its slug, so the entry may come from a request with another display name.
  const name = request.context?.company?.name;
  const jobs = name === undefined ? entry.jobs : entry.jobs.map((job) => ({ ...job, company: name }));
  return { body: undefined, jobs, dropped: entry.dropped, page, next, origin, fetchedAt: entry.fetchedAt, bytes: 0 };
}

/** Loads one page from the cache or the source, following the cache mode, and keeps the cache current. */
async function loadPage(
  plugin: SourcePlugin,
  request: SourceRequest,
  page: number,
  transport: Transport,
  cache: PageCache | undefined,
  ignore: LoadOptions["ignore"],
): Promise<LoadedPage> {
  const key = cacheKey(plugin, request);
  const stored = cache ? await cache.store.get(key) : undefined;
  const entry = stored === undefined || ignore === "entries" ? undefined : parseEntry(stored);
  const now = cache?.now() ?? Date.now();
  if (cache?.mode === "cached") {
    if (entry) return fromEntry(entry, request, page, "cache");
    throw new JobRadarError("NOT_CACHED", `${plugin.label}: no cached response for ${request.label ?? request.url}`);
  }
  if (entry && cache?.mode === "stale" && ignore !== "window" && now - entry.fetchedAt < cache.freshnessMs) {
    return fromEntry(entry, request, page, "cache");
  }

  try {
    const validators = entry && {
      ...(entry.etag ? { etag: entry.etag } : {}),
      ...(entry.lastModified ? { lastModified: entry.lastModified } : {}),
    };
    const { response, url } = await send(plugin, request, transport, { validators, preferredUrl: entry?.url });
    if (response.status === 304 && entry) {
      const confirmed = { ...entry, fetchedAt: now };
      await cache?.store.set(key, serializeEntry(confirmed));
      if (cache) await confirmDescriptions(plugin, entry.jobs, cache, now);
      return { ...fromEntry(confirmed, request, page, "unchanged"), bytes: response.bytes };
    }
    const body = decode(plugin, request, response.text);
    const { jobs, dropped } = callPlugin(plugin, () => {
      const parsed = plugin.parse(body, request.context ?? {});
      if (!Array.isArray(parsed.jobs)) throw new TypeError("parse did not return a list of jobs");
      return { jobs: parsed.jobs, dropped: parsed.dropped ?? 0 };
    });
    const next = callPlugin(plugin, () => plugin.next?.(body, request, page));
    if (cache) {
      const etag = response.headers["etag"];
      const lastModified = response.headers["last-modified"];
      const fresh: CacheEntry = {
        fetchedAt: now,
        ...(etag ? { etag } : {}),
        ...(lastModified ? { lastModified } : {}),
        url,
        jobs,
        dropped,
        ...(next ? { next: storedRequest(next) } : {}),
        bytes: response.bytes,
      };
      await cache.store.set(key, serializeEntry(fresh));
    }
    return { body, jobs, dropped, page, next, origin: "loaded", fetchedAt: now, bytes: response.bytes };
  } catch (error) {
    if (!entry) throw error;
    return { ...fromEntry(entry, request, page, "old"), error: asJobRadarError(error) };
  }
}

/**
 * Loads the pages of one request chain, at most `maxPages`. Once a page falls back to its cached
 * state, the rest of the chain comes from the cache too, without asking the source again. A page
 * the cache does not have ends the chain with `NOT_CACHED`, after the pages before it were yielded.
 */
export async function* loadPages(
  plugin: SourcePlugin,
  first: SourceRequest,
  transport: Transport,
  { maxPages, cache, ignore }: LoadOptions,
): AsyncGenerator<LoadedPage> {
  let request: SourceRequest | undefined = first;
  let fallenBack: JobRadarError | undefined;
  for (let page = 1; request && page <= maxPages; page++) {
    let loaded: LoadedPage;
    if (fallenBack && cache) {
      try {
        loaded = { ...(await loadPage(plugin, request, page, transport, { ...cache, mode: "cached" }, undefined)), origin: "old" };
      } catch {
        throw new JobRadarError(
          "NOT_CACHED",
          `${plugin.label}: page ${page} of ${first.label ?? first.url} is not cached, so the list ends after page ${page - 1} (${fallenBack.message})`,
        );
      }
    } else {
      loaded = await loadPage(plugin, request, page, transport, cache, ignore);
      fallenBack = loaded.origin === "old" ? loaded.error : undefined;
    }
    yield loaded;
    request = loaded.next;
  }
}

/** Lets at most `max` requests run at once. */
export function limitConcurrency(transport: Transport, max: number): Transport {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (request) => {
    while (active >= max) await new Promise<void>((resume) => waiting.push(resume));
    active++;
    try {
      return await transport(request);
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/** How one source uses the cache of a run, or undefined without a cache. */
export function pageCacheFor(plugin: SourcePlugin, options: CacheOptions | undefined): PageCache | undefined {
  if (!options) return undefined;
  return {
    store: options.store,
    mode: options.mode ?? "stale",
    freshnessMs: options.freshnessMs?.[plugin.id] ?? DEFAULT_FRESHNESS_MS[plugin.kind],
    now: options.now ?? Date.now,
  };
}

/** The filters a run applies to every source's jobs. */
interface JobFilters {
  region?: RegionDefinition | undefined;
  /** Applied to aggregators only. */
  roles?: readonly RolePreset[] | undefined;
  /** The clock for a source's maximum age. */
  now: () => number;
}

interface Chain {
  jobs: JobSummary[];
  pages: LoadedPage[];
  error?: SourceError;
  note?: string;
}

/** The configuration a plugin sees: the resolved settings and the run's region, never one given in the configuration. */
function pluginConfig(configured: SourceConfig, settings: SourceSettings, region: RegionDefinition | undefined): SourceConfig {
  const { region: _ignored, ...rest } = configured;
  return { ...rest, settings, ...(region ? { region } : {}) };
}

/** The configuration for reloading a source's whole listing outside a run: its settings resolved, and the run's region if there is one. */
export function listingConfig(plugin: SourcePlugin, configured: SourceConfig, region?: RegionDefinition): SourceConfig {
  const { maxPages, maxAgeDays } = resolveSettings(plugin, configured.settings, DEFAULT_MAX_PAGES);
  return pluginConfig(configured, { maxPages, ...(maxAgeDays === undefined ? {} : { maxAgeDays }) }, region);
}

/** What one source gave: its jobs, its status and the listings loaded from the source this run. */
interface SourceRun {
  jobs: JobSummary[];
  status: SourceStatus;
  listings: LoadedPage[];
}

async function runSource(
  plugin: SourcePlugin,
  configured: SourceConfig,
  transport: Transport,
  runMaxPages: number,
  cache: PageCache | undefined,
  filters: JobFilters,
): Promise<SourceRun> {
  const status: SourceStatus = {
    source: plugin.id,
    label: plugin.label,
    kind: plugin.kind,
    state: "ok",
    jobs: 0,
    requests: 0,
    pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 },
    bytes: 0,
    dropped: 0,
    errors: [],
  };
  const skipped = (note: string) => ({ jobs: [], listings: [], status: { ...status, state: "skipped" as const, note } });

  let requests: readonly SourceRequest[];
  let buildErrors: SourceError[] = [];
  let config: SourceConfig;
  let maxPages: number;
  let maxAgeDays: number | undefined;
  try {
    ({ maxPages, maxAgeDays } = resolveSettings(plugin, configured.settings, runMaxPages));
    config = pluginConfig(configured, { maxPages, ...(maxAgeDays === undefined ? {} : { maxAgeDays }) }, filters.region);
    const reason = callPlugin(plugin, () => plugin.skip?.(config));
    if (reason) return skipped(reason);
    try {
      requests = callPlugin(plugin, () => requestsOf(plugin, config));
    } catch (error) {
      // Only a refusal of the configuration may be company-specific; any other error is a plugin bug.
      if (!(error instanceof JobRadarError && error.code === "INVALID_CONFIG") || (config.companies?.length ?? 0) < 2) throw error;
      ({ requests, errors: buildErrors } = requestsPerCompany(plugin, config));
      if (requests.length === 0) {
        return { jobs: [], listings: [], status: { ...status, state: "error", errors: buildErrors } };
      }
    }
  } catch (error) {
    const { code, message } = asJobRadarError(error);
    return { jobs: [], listings: [], status: { ...status, state: "error", errors: [{ target: plugin.id, code, message }] } };
  }
  if (requests.length === 0) return skipped("No companies or search terms configured");

  const counting: Transport = (request) => {
    status.requests++;
    return transport(request);
  };
  // Collected per request chain, so jobs and errors keep the order of the requests.
  const chains = await Promise.all(
    requests.map(async (first): Promise<Chain> => {
      const target = first.label ?? first.url;
      const chain: Chain = { jobs: [], pages: [] };
      try {
        for await (const loaded of loadPages(plugin, first, counting, { maxPages, cache })) {
          chain.pages.push(loaded);
          chain.jobs.push(...loaded.jobs);
          if (loaded.error) {
            const { code, message } = loaded.error;
            chain.error = { target, code, message: `${message} (kept the cached state)` };
          }
          if (loaded.next && loaded.page === maxPages) chain.note = `Stopped after ${maxPages} pages for ${target}`;
        }
      } catch (error) {
        const { code, message } = asJobRadarError(error);
        chain.error = { target, code, message };
      }
      return chain;
    }),
  );
  const pages = chains.flatMap((chain) => chain.pages);
  status.errors = [...buildErrors, ...chains.flatMap((chain) => (chain.error ? [chain.error] : []))];
  // A source that refuses every request for lack of a token says so once, not once per company.
  const refusals = status.errors.filter(({ code }) => code === "UNAUTHORIZED");
  if (refusals.length > 1) {
    status.errors = [...status.errors.filter(({ code }) => code !== "UNAUTHORIZED"), { target: plugin.id, code: "UNAUTHORIZED", message: refusals[0]?.message ?? "" }];
  }
  const notes = chains.flatMap((chain) => (chain.note ? [chain.note] : []));
  for (const { origin, bytes, dropped } of pages) {
    status.pages[origin]++;
    status.bytes += bytes;
    status.dropped += dropped;
  }
  const fromCache = pages.filter(({ origin }) => origin !== "loaded");
  if (cache && fromCache.length > 0) {
    const now = cache.now();
    status.cacheAgeMs = Math.max(...fromCache.map(({ fetchedAt }) => Math.max(0, now - fetchedAt)));
  }

  const seen = new Set<string>();
  let jobs: JobSummary[];
  try {
    jobs = chains.flatMap((chain) => chain.jobs).filter((job) => {
      if (seen.has(job.id) || (plugin.keep && !callPlugin(plugin, () => plugin.keep?.(job, config)))) return false;
      seen.add(job.id);
      return true;
    });
  } catch (error) {
    const { code, message } = asJobRadarError(error);
    status.errors.push({ target: plugin.id, code, message });
    status.state = "error";
    if (notes.length > 0) status.note = notes.join("; ");
    return { jobs: [], listings: [], status };
  }
  if (plugin.kind === "board") status.openPositions = listedPositions(plugin.id, config.companies ?? [], jobs);
  const filtered: NonNullable<SourceStatus["filtered"]> = {};
  const { region, roles } = filters;
  if (maxAgeDays !== undefined) {
    const earliest = earliestDate(filters.now(), maxAgeDays);
    const recent = jobs.filter((job) => job.postedOn === undefined || job.postedOn >= earliest);
    if (recent.length < jobs.length) filtered.age = jobs.length - recent.length;
    jobs = recent;
  }
  if (region) {
    const inside = jobs.filter((job) => inRegion(job, region));
    if (inside.length < jobs.length) filtered.region = jobs.length - inside.length;
    jobs = inside;
  }
  if (roles && plugin.kind === "aggregator") {
    const onRole = jobs.filter((job) => matchesRole(job.title, roles));
    if (onRole.length < jobs.length) filtered.role = jobs.length - onRole.length;
    jobs = onRole;
  }
  if (Object.keys(filtered).length > 0) status.filtered = filtered;
  status.jobs = jobs.length;
  if (status.errors.length > 0) status.state = pages.length > 0 ? "partial" : "error";
  if (notes.length > 0) status.note = notes.join("; ");
  return { jobs, status, listings: pages.filter(({ origin }) => origin === "loaded") };
}

/**
 * What a board source listed per company, before the view filters. A configured company none of the jobs belongs to (by board)
 * counts zero, under the identity of its configured name or, without one, of its slug.
 */
function listedPositions(source: string, companies: readonly CompanyRef[], jobs: readonly JobSummary[]): { company: string; open: number }[] {
  const counts = new Map<string, number>();
  const boards = new Set<string>();
  for (const job of jobs) {
    const identity = companyIdentity(job);
    if (identity.startsWith("posting:")) continue;
    counts.set(identity, (counts.get(identity) ?? 0) + 1);
    boards.add(foldText(job.board ?? "").trim());
  }
  for (const { slug, name } of companies) {
    if (boards.has(foldText(slug).trim())) continue;
    const identity = companyIdentity({ id: slug, source, company: name ?? slug, board: slug });
    if (!identity.startsWith("posting:") && !counts.has(identity)) counts.set(identity, 0);
  }
  return [...counts].map(([company, open]) => ({ company, open }));
}

/**
 * Tells whether a job of a source has text, for the source's data quality. Only a source whose listing carries the
 * text can say so, and only when every job's listing was loaded this run (a cached page keeps no body); otherwise the
 * text is not measured and this is undefined.
 */
function textTest(plugin: SourcePlugin, listings: readonly LoadedPage[], jobs: readonly JobSummary[]): ((job: JobSummary) => boolean) | undefined {
  if (plugin.descriptionRequest || !plugin.parseDescription) return undefined;
  const parse = plugin.parseDescription;
  const withText = new Set<string>();
  const seen = new Set<string>();
  for (const { body, jobs: page } of listings) {
    for (const job of page) {
      seen.add(job.id);
      try {
        const text = parse(body, job);
        if (typeof text === "string" && text.trim() !== "") withText.add(job.id);
      } catch {
        // A text the plugin cannot read counts as missing.
      }
    }
  }
  if (jobs.some((job) => !seen.has(job.id))) return undefined;
  return (job) => withText.has(job.id);
}

/**
 * Runs every plugin against its configuration through `transport` and returns the jobs, in plugin
 * order, with one status per plugin. A failing source never fails the run; its status says why.
 */
export async function runSources(
  plugins: readonly SourcePlugin[],
  config: RunConfig,
  transport: Transport,
  options: RunOptions = {},
): Promise<RunResult> {
  const { concurrency = DEFAULT_CONCURRENCY } = options;
  const limited = limitConcurrency(transport, Number.isInteger(concurrency) && concurrency > 0 ? concurrency : 1);
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new JobRadarError("INVALID_OPTION", `maxPages must be a whole number of at least 1, got ${String(maxPages)}`);
  }
  // A credential that a plugin puts into a URL must not reach the cache, which keeps URLs; see `redactingStore`.
  const secrets = credentialValues(Object.values(config));
  const cache = options.cache && { ...options.cache, store: guardedStore(redactingStore(options.cache.store, secrets)) };
  if (cache && cache.mode !== "cached") await pruneExpired(cache);
  const filters: JobFilters = {
    region: options.region,
    roles: options.roles === false ? undefined : (options.roles ?? ROLE_PRESETS),
    now: options.now ?? options.cache?.now ?? Date.now,
  };
  const caches = plugins.map((plugin) => pageCacheFor(plugin, cache));
  const results = await Promise.all(
    plugins.map((plugin, index) => runSource(plugin, config[plugin.id] ?? {}, limited, maxPages, caches[index], filters)),
  );
  const sources = results.map(({ status }) => status);
  // A message may quote a request, whose URL may hold a credential.
  for (const status of sources) {
    const own = credentialValues([config[status.source]]);
    if (own.length === 0) continue;
    status.errors = status.errors.map((error) => ({ ...error, target: withoutSecrets(error.target, own), message: withoutSecrets(error.message, own) }));
    if (status.note !== undefined) status.note = withoutSecrets(status.note, own);
  }
  const jobs = results.flatMap(({ jobs }) => jobs);
  const unique = options.dedupe === false ? jobs : dedupeJobs(jobs, Object.fromEntries(plugins.map(({ id, kind }) => [id, kind])));
  const keptIds = new Set(unique.map((job) => job.id));
  const kept = new Set(unique);
  // After every filter and the dedupe, so that only the result's jobs get a description entry.
  for (const [index, plugin] of plugins.entries()) {
    const pageCache = caches[index];
    if (pageCache && pageCache.mode !== "cached") await keepDescriptions(plugin, results[index]?.listings ?? [], keptIds, pageCache);
  }
  for (const [index, plugin] of plugins.entries()) {
    const status = sources[index];
    const own = unique.filter((job) => job.source === plugin.id);
    const quality = status && dataQuality(own, textTest(plugin, results[index]?.listings ?? [], own));
    if (status && quality) status.quality = quality;
  }
  if (options.dedupe === false) return { sources, jobs };
  for (const status of sources) {
    const removed = jobs.filter((job) => job.source === status.source && !kept.has(job)).length;
    if (removed === 0) continue;
    status.jobs -= removed;
    status.filtered = { ...status.filtered, duplicates: removed };
  }
  return { sources, jobs: unique };
}
