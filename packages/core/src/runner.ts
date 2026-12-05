import { JobRadarError, type JobRadarErrorCode } from "./errors.js";
import type { SourceConfig, SourcePlugin, SourceRequest } from "./plugin.js";
import type { JobSummary } from "./posting.js";
import type { Transport, TransportResponse } from "./transport.js";

/** No request chain follows more pages than this, whatever the source says. */
export const DEFAULT_MAX_PAGES = 50;
const DEFAULT_CONCURRENCY = 8;

/** What the user configured, by plugin id. A plugin without an entry gets an empty configuration. */
export type RunConfig = Readonly<Record<string, SourceConfig>>;

export interface RunOptions {
  /** Hard limit of pages per request chain. */
  maxPages?: number;
  /** Requests in flight at the same time, across all sources. */
  concurrency?: number;
}

export type SourceState = "ok" | "partial" | "error" | "skipped";

export interface SourceError {
  /** The request's label (for example the company slug), or its URL. */
  target: string;
  code: JobRadarErrorCode;
  message: string;
}

export interface SourceStatus {
  source: string;
  label: string;
  kind: SourcePlugin["kind"];
  /** `partial`: some requests failed but jobs loaded; `error`: nothing loaded. */
  state: SourceState;
  /** Jobs returned for this source. */
  jobs: number;
  /** HTTP requests sent, fallbacks included. */
  requests: number;
  errors: SourceError[];
  /** Why the source was skipped, or that a request chain hit the page limit. */
  note?: string;
}

export interface RunResult {
  sources: SourceStatus[];
  jobs: JobSummary[];
}

/** One loaded page: its decoded body, its jobs and the request for the page after it. */
export interface LoadedPage {
  body: unknown;
  jobs: JobSummary[];
  page: number;
  next: SourceRequest | undefined;
}

function asJobRadarError(error: unknown): JobRadarError {
  if (error instanceof JobRadarError) return error;
  return new JobRadarError("UNEXPECTED_RESPONSE", String(error));
}

/** The host of `url` for messages, or `url` itself when it does not parse. */
function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/** Sends a request, trying its fallback URLs while the answer is 404. */
async function send(plugin: SourcePlugin, request: SourceRequest, transport: Transport): Promise<TransportResponse> {
  const urls = [request.url, ...(request.fallbacks ?? [])];
  let status = 0;
  for (const url of urls) {
    let response: TransportResponse;
    try {
      response = await transport({
        url,
        method: request.method ?? "GET",
        headers: request.headers ?? {},
        ...(request.body === undefined ? {} : { body: request.body }),
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("NETWORK", `Could not reach ${hostOf(url)}: ${String(error)}`);
    }
    if (isSuccess(response.status)) return response;
    status = response.status;
    if (status !== 404) break;
  }
  if (status === 404 && plugin.kind === "board") {
    throw new JobRadarError("BOARD_NOT_FOUND", `No ${plugin.label} job board for "${request.label ?? request.url}"`);
  }
  throw new JobRadarError("NETWORK", `${plugin.label} answered with HTTP ${status}`);
}

/** Sends a request and decodes the body by the plugin's format. */
export async function loadBody(plugin: SourcePlugin, request: SourceRequest, transport: Transport): Promise<unknown> {
  const { text } = await send(plugin, request, transport);
  if (plugin.format === "xml") return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `Response from ${hostOf(request.url)} is not JSON`);
  }
}

/** Loads the pages of one request chain, at most `maxPages`. */
export async function* loadPages(
  plugin: SourcePlugin,
  first: SourceRequest,
  transport: Transport,
  maxPages: number,
): AsyncGenerator<LoadedPage> {
  let request: SourceRequest | undefined = first;
  for (let page = 1; request && page <= maxPages; page++) {
    const body = await loadBody(plugin, request, transport);
    const jobs = plugin.parse(body, request.context ?? {});
    const next: SourceRequest | undefined = plugin.next?.(body, request, page);
    yield { body, jobs, page, next };
    request = next;
  }
}

/** Lets at most `max` requests run at once. */
function limitConcurrency(transport: Transport, max: number): Transport {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (request) => {
    while (active >= max) await new Promise<void>((resume) => waiting.push(resume));
    active++;
    try {
      return await transport(request);
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

async function runSource(
  plugin: SourcePlugin,
  config: SourceConfig,
  transport: Transport,
  maxPages: number,
): Promise<{ jobs: JobSummary[]; status: SourceStatus }> {
  const status: SourceStatus = {
    source: plugin.id,
    label: plugin.label,
    kind: plugin.kind,
    state: "ok",
    jobs: 0,
    requests: 0,
    errors: [],
  };
  const skipped = (note: string) => ({ jobs: [], status: { ...status, state: "skipped" as const, note } });

  let requests: readonly SourceRequest[];
  try {
    const reason = plugin.skip?.(config);
    if (reason) return skipped(reason);
    requests = plugin.requests(config);
  } catch (error) {
    const { code, message } = asJobRadarError(error);
    return { jobs: [], status: { ...status, state: "error", errors: [{ target: plugin.id, code, message }] } };
  }
  if (requests.length === 0) return skipped("No companies or search terms configured");

  const counting: Transport = (request) => {
    status.requests++;
    return transport(request);
  };
  // Collected per request chain, so jobs and errors keep the order of the requests.
  const chains = await Promise.all(
    requests.map(async (first) => {
      const target = first.label ?? first.url;
      const chain: { jobs: JobSummary[]; error?: SourceError; note?: string } = { jobs: [] };
      try {
        for await (const { jobs, page, next } of loadPages(plugin, first, counting, maxPages)) {
          chain.jobs.push(...jobs);
          if (next && page === maxPages) chain.note = `Stopped after ${maxPages} pages for ${target}`;
        }
      } catch (error) {
        const { code, message } = asJobRadarError(error);
        chain.error = { target, code, message };
      }
      return chain;
    }),
  );
  const loaded = chains.flatMap((chain) => chain.jobs);
  status.errors = chains.flatMap((chain) => (chain.error ? [chain.error] : []));
  const notes = chains.flatMap((chain) => (chain.note ? [chain.note] : []));

  const seen = new Set<string>();
  const jobs = loaded.filter((job) => {
    if (seen.has(job.id) || (plugin.keep && !plugin.keep(job, config))) return false;
    seen.add(job.id);
    return true;
  });
  status.jobs = jobs.length;
  if (status.errors.length > 0) status.state = loaded.length > 0 ? "partial" : "error";
  if (notes.length > 0) status.note = notes.join("; ");
  return { jobs, status };
}

/**
 * Runs every plugin against its configuration through `transport` and returns the jobs, in plugin
 * order, with one status per plugin. A failing source never fails the run; its status says why.
 */
export async function runSources(
  plugins: readonly SourcePlugin[],
  config: RunConfig,
  transport: Transport,
  options: RunOptions = {},
): Promise<RunResult> {
  const { concurrency = DEFAULT_CONCURRENCY } = options;
  const limited = limitConcurrency(transport, Number.isInteger(concurrency) && concurrency > 0 ? concurrency : 1);
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const results = await Promise.all(
    plugins.map((plugin) => runSource(plugin, config[plugin.id] ?? {}, limited, maxPages)),
  );
  return {
    sources: results.map(({ status }) => status),
    jobs: results.flatMap(({ jobs }) => jobs),
  };
}
