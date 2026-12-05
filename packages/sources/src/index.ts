import { resolveWith, type JobPosting, type ResolveOptions, type SourcePlugin } from "@job-radar/core";
import { ashbyPlugin } from "./ashby/index.js";

/** Plugins in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin];

/** Resolves a posting URL with the default plugins. */
export function resolvePosting(
  url: string,
  options: Omit<ResolveOptions, "plugins"> = {},
): Promise<JobPosting> {
  return resolveWith(url, { ...options, plugins: defaultPlugins });
}
