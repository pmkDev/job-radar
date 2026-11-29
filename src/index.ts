import type { JobPosting } from "./core/posting.js";
import { resolveWith, type ResolveOptions } from "./core/resolve.js";
import { defaultPlugins } from "./plugins/index.js";

export { JobRadarError, type JobRadarErrorCode } from "./core/errors.js";
export type { FetchContext, SourcePlugin } from "./core/plugin.js";
export type { JobPosting } from "./core/posting.js";
export { SECTION_KINDS, splitSections, type PostingSection, type SectionKind } from "./core/sections.js";
export { DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS, resolveWith, type ResolveOptions } from "./core/resolve.js";
export { defaultPlugins } from "./plugins/index.js";

/** Resolves a posting URL with the default plugins. */
export function resolvePosting(
  url: string,
  options: Omit<ResolveOptions, "plugins"> = {},
): Promise<JobPosting> {
  return resolveWith(url, { ...options, plugins: defaultPlugins });
}
