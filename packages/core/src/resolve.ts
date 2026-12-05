import { JobRadarError } from "./errors.js";
import { jobId } from "./job.js";
import type { SourcePlugin } from "./plugin.js";
import type { JobPosting, JobSummary } from "./posting.js";
import { guardedStore, type CacheOptions } from "./cache.js";
import { callPlugin, DEFAULT_MAX_PAGES, loadBody, loadPages, pageCacheFor, requestsOf } from "./runner.js";
import type { Transport } from "./transport.js";

export interface ResolveOptions {
  plugins: readonly SourcePlugin[];
  transport: Transport;
  /**
   * Listing pages go through this cache. A plugin whose full text is in the listing loads its pages
   * from the source, because the cache keeps no response bodies, and stores them for later runs; in
   * mode `cached` such a plugin cannot resolve a posting and fails with `NOT_CACHED`.
   */
  cache?: CacheOptions;
}

/** The job's full text, from its own request or from the listing body it was found in. */
async function descriptionOf(
  plugin: SourcePlugin,
  job: JobSummary,
  listingBody: unknown,
  transport: Transport,
): Promise<string> {
  const request = callPlugin(plugin, () => plugin.descriptionRequest?.(job));
  const body = request ? await loadBody(plugin, request, transport) : listingBody;
  const text = callPlugin(plugin, () => plugin.parseDescription?.(body, job));
  if (text === undefined) {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `${plugin.label} returned no full text for ${job.id}`);
  }
  return text;
}

/**
 * Finds the plugin that recognizes `input` as one of its posting URLs, loads the company's listing
 * through the runner and returns the posting with its full text.
 */
export async function resolveWith(input: string, options: ResolveOptions): Promise<JobPosting> {
  const url = URL.parse(input);
  const match = url
    ? options.plugins.flatMap((plugin) => {
        const ref = callPlugin(plugin, () => plugin.postingFromUrl?.(url));
        return ref ? [{ plugin, ref }] : [];
      })[0]
    : undefined;
  if (!match) throw new JobRadarError("UNSUPPORTED_URL", `No plugin supports this URL: ${input}`);

  const { plugin, ref } = match;
  const id = jobId(plugin.id, ref.nativeId);
  const cache = pageCacheFor(plugin, options.cache && { ...options.cache, store: guardedStore(options.cache.store) });
  const needBody = plugin.descriptionRequest === undefined;
  // A posting can be newer than a listing still within its freshness window: before reporting it
  // missing, the listing is revalidated once.
  for (const mode of cache?.mode === "stale" ? (["stale", "force"] as const) : [cache?.mode]) {
    let fromWindow = false;
    const load = { maxPages: DEFAULT_MAX_PAGES, cache: cache && mode && { ...cache, mode }, needBody };
    for (const first of callPlugin(plugin, () => requestsOf(plugin, { companies: [ref.company] }))) {
      for await (const { body, jobs, origin } of loadPages(plugin, first, options.transport, load)) {
        const job = jobs.find((candidate) => candidate.id === id);
        if (job) return { ...job, descriptionText: await descriptionOf(plugin, job, body, options.transport) };
        fromWindow ||= origin === "cache";
      }
    }
    if (!fromWindow) break;
  }
  throw new JobRadarError(
    "POSTING_NOT_FOUND",
    `Posting ${ref.nativeId} is not (or no longer) on the ${plugin.label} board "${ref.company.slug}"`,
  );
}
