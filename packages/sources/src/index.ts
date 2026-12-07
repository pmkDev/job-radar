import {
  fetchTransport,
  loadDescriptionWith,
  resolveWith,
  type CacheOptions,
  type JobPosting,
  type JobSummary,
  type RegionDefinition,
  type SourceConfig,
  type Transport,
} from "@job-radar/core";
import { defaultPlugins } from "./plugins.js";

export { boardSystems, parseCompanyList, type CompanyEntry } from "./companies.js";
export { sourceFreshnessMs } from "./freshness.js";
export { defaultPlugins } from "./plugins.js";
export { starterCompanies } from "./starter-companies.js";

export interface ResolvePostingOptions {
  /** Defaults to a `fetch` transport with the default timeout and size limit. */
  transport?: Transport;
  /** The cache for listing pages and full texts; without it, everything is loaded from the source. */
  cache?: CacheOptions;
  /** What the user configured, by source id; a source's credentials reach its full-text request. */
  config?: Readonly<Record<string, SourceConfig>>;
}

export interface LoadDescriptionOptions extends ResolvePostingOptions {
  /** The region of the run the job came from; a listing that is reloaded to find the text is asked for like the run asked. */
  region?: RegionDefinition;
}

/** Resolves a posting URL with the default plugins and returns the full posting. */
export function resolvePosting(url: string, options: ResolvePostingOptions = {}): Promise<JobPosting> {
  return resolveWith(url, {
    plugins: defaultPlugins,
    transport: options.transport ?? fetchTransport(),
    ...(options.cache ? { cache: options.cache } : {}),
  });
}

/**
 * Loads the full text of a job that a run returned, with the default plugins. Texts stay in the cache
 * for 30 days unless the job's change stamp changes; Ashby's come from its board listing.
 */
export function loadDescription(job: JobSummary, options: LoadDescriptionOptions = {}): Promise<string> {
  return loadDescriptionWith(job, {
    plugins: defaultPlugins,
    transport: options.transport ?? fetchTransport(),
    ...(options.cache ? { cache: options.cache } : {}),
    ...(options.config ? { config: options.config } : {}),
    ...(options.region ? { region: options.region } : {}),
  });
}
