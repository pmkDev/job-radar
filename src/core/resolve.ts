import { JobRadarError } from "./errors.js";
import type { FetchContext, SourcePlugin } from "./plugin.js";
import type { JobPosting } from "./posting.js";

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

export interface ResolveOptions {
  plugins: readonly SourcePlugin[];
  fetch?: typeof fetch;
  maxBytes?: number;
}

/** Finds the plugin that understands `url` and loads the posting through it. */
export async function resolveWith(input: string, options: ResolveOptions): Promise<JobPosting> {
  const url = URL.parse(input);
  const plugin = url && options.plugins.find((p) => p.canHandle(url));
  if (!url || !plugin) {
    throw new JobRadarError("UNSUPPORTED_URL", `No plugin supports this URL: ${input}`);
  }
  const context: FetchContext = {
    fetch: options.fetch ?? globalThis.fetch,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
  };
  return plugin.fetchPosting(url, context);
}
