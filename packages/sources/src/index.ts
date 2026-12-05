import { fetchTransport, resolveWith, type JobPosting, type SourcePlugin, type Transport } from "@job-radar/core";
import { ashbyPlugin } from "./ashby/index.js";

/** Every plugin, in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin];

export interface ResolvePostingOptions {
  /** Defaults to a `fetch` transport with the default timeout and size limit. */
  transport?: Transport;
}

/** Resolves a posting URL with the default plugins and returns the full posting. */
export function resolvePosting(url: string, options: ResolvePostingOptions = {}): Promise<JobPosting> {
  return resolveWith(url, { plugins: defaultPlugins, transport: options.transport ?? fetchTransport() });
}
