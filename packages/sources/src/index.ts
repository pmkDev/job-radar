import {
  fetchTransport,
  resolveWith,
  type CacheOptions,
  type JobPosting,
  type Transport,
} from "@job-radar/core";
import { defaultPlugins } from "./plugins.js";

export { boardSystems, parseCompanyList, type CompanyEntry } from "./companies.js";
export { defaultPlugins } from "./plugins.js";
export { starterCompanies } from "./starter-companies.js";

export interface ResolvePostingOptions {
  /** Defaults to a `fetch` transport with the default timeout and size limit. */
  transport?: Transport;
  /** The cache for listing pages; without it, every page is loaded from the source. */
  cache?: CacheOptions;
}

/** Resolves a posting URL with the default plugins and returns the full posting. */
export function resolvePosting(url: string, options: ResolvePostingOptions = {}): Promise<JobPosting> {
  return resolveWith(url, {
    plugins: defaultPlugins,
    transport: options.transport ?? fetchTransport(),
    ...(options.cache ? { cache: options.cache } : {}),
  });
}
