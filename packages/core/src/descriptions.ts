import {
  DESCRIPTION_TTL_MS,
  descriptionKey,
  guardedStore,
  parseDescriptionEntry,
  serializeDescription,
  type CacheMode,
  type CacheOptions,
  type CacheStore,
} from "./cache.js";
import { credentialValues, redactingStore } from "./secrets.js";
import { JobRadarError } from "./errors.js";
import type { SourceConfig, SourcePlugin } from "./plugin.js";
import type { RegionDefinition } from "./regions.js";
import type { JobSummary } from "./posting.js";
import { callPlugin, DEFAULT_MAX_PAGES, keepDescriptions, listingConfig, loadBody, loadPages, pageCacheFor, requestsOf, type PageCache } from "./runner.js";
import type { Transport } from "./transport.js";

export interface DescriptionOptions {
  plugins: readonly SourcePlugin[];
  transport: Transport;
  /** What the user configured, by plugin id, as for `runSources`; a source's credentials reach its description request. */
  config?: Readonly<Record<string, SourceConfig>>;
  /**
   * The region of the run the job came from. A source that narrows its requests by region is
   * reloaded with it, as the run asked, so the job is in the listing. Without it, no region applies.
   */
  region?: RegionDefinition;
  /**
   * Full texts go through this cache: within `descriptionTtlMs` (30 days by default) and while the
   * job's change stamp stays the same, a text is not loaded again. Listing pages loaded to find a
   * text go through it too. Storage errors turn the cache off, never fail a call.
   */
  cache?: CacheOptions;
}

/** The description cache as one call uses it. */
export interface DescriptionCache {
  store: CacheStore;
  mode: CacheMode;
  ttlMs: number;
  now: () => number;
}

/** How a call uses the description cache, or undefined without a cache. `options.store` should already be guarded. */
export function descriptionCacheFor(options: CacheOptions | undefined): DescriptionCache | undefined {
  if (!options) return undefined;
  return {
    store: options.store,
    mode: options.mode ?? "stale",
    ttlMs: options.descriptionTtlMs ?? DESCRIPTION_TTL_MS,
    now: options.now ?? Date.now,
  };
}

function postingNotFound(plugin: SourcePlugin, job: JobSummary): JobRadarError {
  return new JobRadarError("POSTING_NOT_FOUND", `${plugin.label} has no posting ${job.id} (any more)`);
}

/** The job's full text from `body`, which is a description response or a listing that contains the job. */
function textIn(plugin: SourcePlugin, job: JobSummary, body: unknown): string {
  const text = callPlugin(plugin, () => plugin.parseDescription?.(body, job));
  if (text === undefined) {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `${plugin.label} returned no full text for ${job.id}`);
  }
  return text;
}

/**
 * Loads the listing of the job's board until a page contains the job, and returns the text in it.
 * With `revalidate`, the listing is only asked for with the stored validators, and the result is
 * undefined when the source confirmed the page that has the job: its text is then in the description cache.
 */
function textFromListing(plugin: SourcePlugin, job: JobSummary, transport: Transport, pages: PageCache | undefined, sourceConfig: SourceConfig, region: RegionDefinition | undefined, revalidate: false): Promise<string>;
function textFromListing(plugin: SourcePlugin, job: JobSummary, transport: Transport, pages: PageCache | undefined, sourceConfig: SourceConfig, region: RegionDefinition | undefined, revalidate: boolean): Promise<string | undefined>;
async function textFromListing(
  plugin: SourcePlugin,
  job: JobSummary,
  transport: Transport,
  pages: PageCache | undefined,
  sourceConfig: SourceConfig,
  region: RegionDefinition | undefined,
  revalidate: boolean,
): Promise<string | undefined> {
  let config: SourceConfig;
  if (plugin.kind === "board") {
    if (!job.board) throw new JobRadarError("PLUGIN_ERROR", `Plugin ${plugin.id} left out the board of ${job.id}`);
    config = { companies: [{ slug: job.board }] };
  } else {
    // An aggregator's text exists only in its listing. A run that took the listing from the cache
    // wrote no entry for this job, so the listing is loaded once more, here, when its text is opened.
    // Configured and asked for like a run does, so a source that needs a key does not send a keyless request.
    config = listingConfig(plugin, sourceConfig, region);
    const reason = callPlugin(plugin, () => plugin.skip?.(config));
    if (reason) throw new JobRadarError("INVALID_CONFIG", reason);
  }
  // The listing is walked as far as a run would walk it, not further.
  const maxPages = config.settings?.maxPages ?? DEFAULT_MAX_PAGES;
  const load = { maxPages, cache: pages, ignore: revalidate ? ("window" as const) : ("entries" as const) };
  for (const first of callPlugin(plugin, () => requestsOf(plugin, config))) {
    for await (const page of loadPages(plugin, first, transport, load)) {
      const { body, jobs, origin, error } = page;
      if (origin === "old" && error) throw error;
      // The board was asked for by name, so the texts of its other jobs are likely to be asked for next.
      // An aggregator's listing is large and mostly unread, so only the requested job gets an entry.
      if (pages && origin === "loaded" && plugin.kind === "board") await keepDescriptions(plugin, [page], new Set(jobs.map((job) => job.id)), pages);
      if (!jobs.some((candidate) => candidate.id === job.id)) continue;
      return body === undefined ? undefined : textIn(plugin, job, body);
    }
  }
  throw postingNotFound(plugin, job);
}

export interface DescribeOptions {
  cache?: DescriptionCache | undefined;
  /** The listing cache, for a plugin whose listing holds the full text. */
  pages?: PageCache | undefined;
  /** The source's configuration, for a description request that needs a credential. */
  config?: SourceConfig | undefined;
  /** The region of the run, for a plugin whose listing request depends on it. */
  region?: RegionDefinition | undefined;
  /** The decoded listing response the job came from, when the plugin's listing holds the full text. */
  listingBody?: unknown;
}

/**
 * The job's full text: from the description cache while it is fresh and the job's change stamp is
 * the same, otherwise from the plugin's description request, or from the listing that holds it.
 */
export async function describeJob(
  plugin: SourcePlugin,
  job: JobSummary,
  transport: Transport,
  { cache, pages, listingBody, region, config = {} }: DescribeOptions = {},
): Promise<string> {
  const key = descriptionKey(job);
  // A listing just loaded from the source is newer than any cached text from it.
  const inListing = listingBody !== undefined && !plugin.descriptionRequest;
  const entry = cache && !inListing ? parseDescriptionEntry(await cache.store.get(key)) : undefined;
  if (cache && entry && entry.changeStamp === job.changeStamp) {
    if (cache.mode === "cached" || (cache.mode === "stale" && cache.now() - entry.fetchedAt < cache.ttlMs)) return entry.text;
  }
  if (cache?.mode === "cached" && !inListing) throw new JobRadarError("NOT_CACHED", `${plugin.label}: no cached full text for ${job.id}`);

  const request = callPlugin(plugin, () => plugin.descriptionRequest?.(job, config));
  let text: string;
  if (request) {
    text = textIn(plugin, job, await loadBody(plugin, request, transport, () => postingNotFound(plugin, job)));
  } else if (inListing) {
    text = textIn(plugin, job, listingBody);
  } else {
    // A text that is only expired, or forced, can be confirmed by asking whether the listing changed.
    const known = entry !== undefined && entry.changeStamp === job.changeStamp;
    const listed = await textFromListing(plugin, job, transport, pages, config, region, known);
    if (listed !== undefined) {
      text = listed;
    } else {
      // The source confirmed the listing, which restarted the clock of the cached text.
      const kept = parseDescriptionEntry(await cache?.store.get(key));
      text = kept && kept.changeStamp === job.changeStamp ? kept.text : await textFromListing(plugin, job, transport, pages, config, region, false);
    }
  }
  if (cache) {
    const fresh = { fetchedAt: cache.now(), ...(job.changeStamp === undefined ? {} : { changeStamp: job.changeStamp }), text };
    await cache.store.set(key, serializeDescription(fresh));
  }
  return text;
}

/**
 * Loads the full text of a job that a run returned, through the plugin of its source. Throws
 * `UNKNOWN_SOURCE` when no plugin in `options.plugins` has the job's source as its id.
 */
export async function loadDescriptionWith(job: JobSummary, options: DescriptionOptions): Promise<string> {
  const plugin = options.plugins.find((candidate) => candidate.id === job.source);
  if (!plugin) throw new JobRadarError("UNKNOWN_SOURCE", `No plugin for source "${job.source}" of ${job.id}`);
  const cache = options.cache && { ...options.cache, store: guardedStore(redactingStore(options.cache.store, credentialValues(Object.values(options.config ?? {})))) };
  return describeJob(plugin, job, options.transport, {
    cache: descriptionCacheFor(cache),
    pages: pageCacheFor(plugin, cache),
    config: options.config?.[plugin.id],
    region: options.region,
  });
}
