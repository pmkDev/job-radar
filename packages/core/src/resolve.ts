import { JobRadarError } from "./errors.js";
import { jobId } from "./job.js";
import type { SourcePlugin } from "./plugin.js";
import type { JobPosting } from "./posting.js";
import { guardedStore, pruneExpired, type CacheOptions } from "./cache.js";
import { describeJob, descriptionCacheFor } from "./descriptions.js";
import { callPlugin, DEFAULT_MAX_PAGES, keepDescriptions, loadPages, pageCacheFor, requestsOf } from "./runner.js";
import type { Transport } from "./transport.js";

export interface ResolveOptions {
  plugins: readonly SourcePlugin[];
  transport: Transport;
  /**
   * Listing pages and full texts go through this cache. A plugin whose full text is in the listing
   * keeps the texts of every job in a listing it loads, so that a posting on a fresh listing needs
   * no request at all.
   */
  cache?: CacheOptions;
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
  const guarded = options.cache && { ...options.cache, store: guardedStore(options.cache.store) };
  if (guarded && guarded.mode !== "cached") await pruneExpired(guarded);
  const cache = pageCacheFor(plugin, guarded);
  const descriptions = descriptionCacheFor(guarded);
  // A posting can be newer than a listing still within its freshness window: before reporting it
  // missing, the listing is revalidated once.
  for (const mode of cache?.mode === "stale" ? (["stale", "force"] as const) : [cache?.mode]) {
    let fromWindow = false;
    const load = { maxPages: DEFAULT_MAX_PAGES, cache: cache && mode && { ...cache, mode } };
    for (const first of callPlugin(plugin, () => requestsOf(plugin, { companies: [ref.company] }))) {
      for await (const page of loadPages(plugin, first, options.transport, load)) {
        const { body, jobs, origin } = page;
        // The board was asked for by name, so the texts of its other jobs are likely to be asked for next.
        if (cache && origin === "loaded") await keepDescriptions(plugin, [page], new Set(jobs.map((job) => job.id)), cache);
        const job = jobs.find((candidate) => candidate.id === id);
        if (job) {
          const descriptionText = await describeJob(plugin, job, options.transport, { cache: descriptions, pages: cache, listingBody: body });
          return { ...job, descriptionText };
        }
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
