import { JobRadarError } from "./errors.js";
import { jobId } from "./job.js";
import type { SourcePlugin } from "./plugin.js";
import type { JobPosting, JobSummary } from "./posting.js";
import { DEFAULT_MAX_PAGES, loadBody, loadPages } from "./runner.js";
import type { Transport } from "./transport.js";

export interface ResolveOptions {
  plugins: readonly SourcePlugin[];
  transport: Transport;
}

/** The job's full text, from its own request or from the listing body it was found in. */
async function descriptionOf(
  plugin: SourcePlugin,
  job: JobSummary,
  listingBody: unknown,
  transport: Transport,
): Promise<string> {
  const request = plugin.descriptionRequest?.(job);
  const body = request ? await loadBody(plugin, request, transport) : listingBody;
  const text = plugin.parseDescription?.(body, job);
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
        const ref = plugin.postingFromUrl?.(url);
        return ref ? [{ plugin, ref }] : [];
      })[0]
    : undefined;
  if (!match) throw new JobRadarError("UNSUPPORTED_URL", `No plugin supports this URL: ${input}`);

  const { plugin, ref } = match;
  const id = jobId(plugin.id, ref.nativeId);
  for (const first of plugin.requests({ companies: [ref.company] })) {
    for await (const { body, jobs } of loadPages(plugin, first, options.transport, DEFAULT_MAX_PAGES)) {
      const job = jobs.find((candidate) => candidate.id === id);
      if (job) return { ...job, descriptionText: await descriptionOf(plugin, job, body, options.transport) };
    }
  }
  throw new JobRadarError(
    "POSTING_NOT_FOUND",
    `Posting ${ref.nativeId} is not (or no longer) on the ${plugin.label} board "${ref.company.slug}"`,
  );
}
