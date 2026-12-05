import type { JobPosting } from "./posting.js";

/** What the caller hands a plugin, so plugins never reach for globals. */
export interface FetchContext {
  fetch: typeof fetch;
  maxBytes: number;
  timeoutMs: number;
}

/** One job platform: recognizes its posting URLs and loads a posting from them. */
export interface SourcePlugin {
  name: string;
  canHandle(url: URL): boolean;
  fetchPosting(url: URL, context: FetchContext): Promise<JobPosting>;
}
