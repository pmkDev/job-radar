import {
  runSources,
  type CacheOptions,
  type JobSummary,
  type PageOrigin,
  type RunConfig,
  type RunResult,
  type SourceError,
  type SourcePlugin,
  type SourceState,
  type Transport,
  type WorkModel,
} from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";

/**
 * A source's state in the radar: the runner's state, `off` for a source that is not enabled and
 * `unavailable` for a source a browser cannot call (no CORS).
 */
export type SourceLineState = SourceState | "off" | "unavailable";

/** One source in the status list. */
export interface SourceLine {
  source: string;
  label: string;
  state: SourceLineState;
  jobs: number;
  /** Pages by origin; all zero for a source that did not run. */
  pages: Record<PageOrigin, number>;
  /** Age of the oldest page that came from the cache, in milliseconds. */
  cacheAgeMs?: number;
  errors: SourceError[];
  /** Why the source was skipped, or that it hit the page limit. */
  note?: string;
}

/** One row of the job table. */
export interface JobRow {
  id: string;
  company: string;
  title: string;
  locations: string[];
  workModel: WorkModel;
  /** `YYYY-MM-DD`. */
  postedOn?: string;
  /** The label of the source the job came from. */
  source: string;
  /** The original posting URL, unchanged; left out unless it is an http or https URL. */
  url?: string;
}

/** What the radar shows: the jobs and the state of every source. */
export interface RadarView {
  rows: JobRow[];
  sources: SourceLine[];
}

export interface LoadRadarOptions {
  /** Every known source, in the order the status list shows them. */
  plugins: readonly SourcePlugin[];
  /** The companies to load, by board system. */
  companies: readonly CompanyEntry[];
  transport: Transport;
  cache?: CacheOptions;
  /** Which sources run; defaults to the official ones. */
  enabled?: (plugin: SourcePlugin) => boolean;
}

const NO_PAGES: Readonly<Record<PageOrigin, number>> = { cache: 0, unchanged: 0, loaded: 0, old: 0 };

function isOfficial(plugin: SourcePlugin): boolean {
  return plugin.official;
}

function runsInBrowser(plugin: SourcePlugin): boolean {
  return plugin.cors !== false;
}

/** The run configuration for `companies`: each board system gets its own companies. */
function radarConfig(companies: readonly CompanyEntry[]): RunConfig {
  const config: Record<string, { companies: { slug: string; name?: string }[] }> = {};
  for (const { system, slug, name } of companies) {
    (config[system] ??= { companies: [] }).companies.push({ slug, ...(name === undefined ? {} : { name }) });
  }
  return config;
}

/** Whether `url` is safe to open as a link: http or https, never `javascript:` or `data:`. */
function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

function jobRow(job: JobSummary, labels: ReadonlyMap<string, string>): JobRow {
  return {
    id: job.id,
    company: job.company,
    title: job.title,
    locations: job.locations,
    workModel: job.workModel,
    ...(job.postedOn === undefined ? {} : { postedOn: job.postedOn }),
    source: labels.get(job.source) ?? job.source,
    ...(isWebUrl(job.url) ? { url: job.url } : {}),
  };
}

/**
 * The radar's view of a runner result: a row per job and a line per plugin, in plugin order. A plugin
 * the result has no status for did not run: it is `unavailable` without CORS and `off` otherwise.
 */
export function radarView(plugins: readonly SourcePlugin[], result: RunResult): RadarView {
  const labels = new Map(plugins.map(({ id, label }) => [id, label]));
  const statuses = new Map(result.sources.map((status) => [status.source, status]));
  const sources = plugins.map((plugin): SourceLine => {
    const status = statuses.get(plugin.id);
    if (!status) {
      const state = runsInBrowser(plugin) ? "off" : "unavailable";
      return { source: plugin.id, label: plugin.label, state, jobs: 0, pages: { ...NO_PAGES }, errors: [] };
    }
    const { source, label, state, jobs, pages, cacheAgeMs, errors, note } = status;
    return {
      source,
      label,
      state,
      jobs,
      pages,
      ...(cacheAgeMs === undefined ? {} : { cacheAgeMs }),
      errors,
      ...(note === undefined ? {} : { note }),
    };
  });
  return { rows: result.jobs.map((job) => jobRow(job, labels)), sources };
}

/** Runs the enabled sources a browser can call for `companies` and returns what the radar shows. */
export async function loadRadar(options: LoadRadarOptions): Promise<RadarView> {
  const { plugins, companies, transport, cache, enabled = isOfficial } = options;
  const running = plugins.filter((plugin) => enabled(plugin) && runsInBrowser(plugin));
  const result = await runSources(running, radarConfig(companies), transport, cache ? { cache } : {});
  return radarView(plugins, result);
}
