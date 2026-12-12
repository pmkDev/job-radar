import {
  loadDescriptionWith,
  openPositionCounts,
  runSources,
  searchTermsFor,
  type CacheOptions,
  type DataQuality,
  type JobSummary,
  type OpenPositionCount,
  type PageOrigin,
  type RegionDefinition,
  type RunConfig,
  type RunResult,
  type SearchSelection,
  type SourceError,
  type SourcePlugin,
  type SourceSettings,
  type SourceState,
  type Transport,
  type WorkModel,
} from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { isProxied } from "./proxy.js";

/**
 * A source's state in the radar: the runner's state, `off` for a source that is not enabled and
 * `unavailable` for a source the app's transport cannot call (no CORS, and no proxy for it).
 */
export type SourceLineState = SourceState | "off" | "unavailable";

/** One source in the status list. */
export interface SourceLine {
  source: string;
  label: string;
  state: SourceLineState;
  /**
   * Whether the jobs are everything the source advertises, apart from jobs outside the radar's region:
   * it answered fully and the runner left nothing out (page limit, age, role filter, duplicates).
   */
  complete: boolean;
  jobs: number;
  /** Pages by origin; all zero for a source that did not run. */
  pages: Record<PageOrigin, number>;
  /** Age of the oldest page that came from the cache, in milliseconds. */
  cacheAgeMs?: number;
  errors: SourceError[];
  /** Why the source was skipped, or that it hit the page limit. */
  note?: string;
  /** Shares of the jobs without location, date and text; absent for a source without jobs. */
  quality?: DataQuality;
}

/** One row of the job table. */
export interface JobRow {
  id: string;
  company: string;
  title: string;
  department?: string;
  team?: string;
  employmentType?: string;
  locations: string[];
  workModel: WorkModel;
  /** Whether the job can be done remotely; a hybrid job usually cannot. */
  remote: boolean;
  /** `YYYY-MM-DD`. */
  postedOn?: string;
  /** Salary as the source words it. */
  compensation?: string;
  /** The id of the source the job came from. */
  sourceId: string;
  /** The label of the source the job came from. */
  source: string;
  /** The source's site, for an aggregator (the terms of some ask for a visible link); left out for a board and unless it is an http or https URL. */
  sourceUrl?: string;
  /** The original posting URL, unchanged; left out unless it is an http or https URL. */
  url?: string;
}

/** What the radar shows: the jobs and the state of every source. */
export interface RadarView {
  rows: JobRow[];
  sources: SourceLine[];
  /** The region the sources were asked for; jobs outside it are not in `rows`. Undefined for jobs anywhere. */
  region?: RegionDefinition;
  /** When the data was fetched, in milliseconds, where that is not when it was loaded (a snapshot); undefined for a live load. */
  fetchedAt?: number;
  /** The summary of every job in `rows` by job id (board and change stamp included), which loading a job's full text needs. */
  summaries?: ReadonlyMap<string, JobSummary>;
  /** The open positions per company that this run observed completely (see `openPositionCounts`); what the history records after a live load. */
  openPositions?: readonly OpenPositionCount[];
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
  /** Jobs outside the region are left out; the sources that can filter by place are asked for it. The app leaves it out and filters in the table. */
  region?: RegionDefinition;
  /** Settings by source id (page limit, maximum age). */
  settings?: Readonly<Record<string, SourceSettings>>;
  /**
   * Credential values by source id, then by credential id. They go into request headers only; nothing here is
   * written to the cache, a status or an error.
   */
  credentials?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** What aggregators search for; without it they search for nothing, as before. The core decides per source (the Bundesagentur searches only with the chosen roles). */
  searchSelection?: SearchSelection;
  /** The clock for the maximum age, in milliseconds; defaults to the cache's clock, then `Date.now`. */
  now?: () => number;
  /** Which sources the transport can call; defaults to `browser`. */
  reach?: Reach;
}

const NO_PAGES: Readonly<Record<PageOrigin, number>> = { cache: 0, unchanged: 0, loaded: 0, old: 0 };

function isOfficial(plugin: SourcePlugin): boolean {
  return plugin.official;
}

/** Whether a browser can call the source (it allows CORS). */
export function runsInBrowser(plugin: SourcePlugin): boolean {
  return plugin.cors !== false;
}

/**
 * Which sources the app's transport can call: `browser` only those that allow CORS (`fetch` in a browser), `proxy`
 * those plus the sources the job-radar proxy forwards (`fetch` in a browser with a proxy configured), `any` every
 * source (curl through the desktop app, or a snapshot the CLI took).
 */
export type Reach = "browser" | "proxy" | "any";

/** Whether a transport of the given reach can call the source. */
export function reaches(plugin: SourcePlugin, reach: Reach): boolean {
  return reach === "any" || runsInBrowser(plugin) || (reach === "proxy" && isProxied(plugin));
}

interface SourceEntry {
  companies?: { slug: string; name?: string }[];
  settings?: SourceSettings;
  searchTerms?: string[];
  credentials?: Record<string, string>;
}

/**
 * The run configuration: each board system gets its own companies, each source its settings, the
 * search terms the core assigns it and its credentials.
 */
function radarConfig(
  companies: readonly CompanyEntry[],
  settings: Readonly<Record<string, SourceSettings>> = {},
  running: readonly SourcePlugin[] = [],
  credentials: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
  selection?: SearchSelection,
): RunConfig {
  // A map, so that an id such as "__proto__" stays a plain key.
  const config = new Map<string, SourceEntry>();
  const entryOf = (id: string) => config.get(id) ?? config.set(id, {}).get(id) ?? {};
  for (const { system, slug, name } of companies) {
    (entryOf(system).companies ??= []).push({ slug, ...(name === undefined ? {} : { name }) });
  }
  for (const [source, entry] of Object.entries(settings)) entryOf(source).settings = entry;
  for (const plugin of running) {
    const terms = selection ? searchTermsFor(plugin, [], selection) : [];
    if (terms.length > 0) entryOf(plugin.id).searchTerms = [...terms];
    const own = credentials[plugin.id];
    if (own && Object.keys(own).length > 0) entryOf(plugin.id).credentials = { ...own };
  }
  return Object.fromEntries(config);
}

/** Whether `url` is safe to open as a link: http or https, never `javascript:` or `data:`. */
export function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

function jobRow(job: JobSummary, labels: ReadonlyMap<string, string>, sites: ReadonlyMap<string, string>): JobRow {
  return {
    id: job.id,
    company: job.company,
    title: job.title,
    ...(job.department === undefined ? {} : { department: job.department }),
    ...(job.team === undefined ? {} : { team: job.team }),
    ...(job.employmentType === undefined ? {} : { employmentType: job.employmentType }),
    locations: job.locations,
    workModel: job.workModel,
    remote: job.remote,
    ...(job.postedOn === undefined ? {} : { postedOn: job.postedOn }),
    ...(job.compensation === undefined ? {} : { compensation: job.compensation }),
    sourceId: job.source,
    source: labels.get(job.source) ?? job.source,
    ...(sites.has(job.source) ? { sourceUrl: sites.get(job.source) as string } : {}),
    ...(isWebUrl(job.url) ? { url: job.url } : {}),
  };
}

/**
 * The radar's view of a runner result: a row per job and a line per plugin, in plugin order. A plugin
 * the result has no status for did not run: it is `unavailable` when the transport of `reach` cannot call it and
 * `off` otherwise.
 */
export function radarView(plugins: readonly SourcePlugin[], result: RunResult, region?: RegionDefinition, reach: Reach = "browser"): RadarView {
  const labels = new Map(plugins.map(({ id, label }) => [id, label]));
  const sites = new Map(plugins.filter(({ kind, site }) => kind === "aggregator" && isWebUrl(site)).map(({ id, site }) => [id, site]));
  const statuses = new Map(result.sources.map((status) => [status.source, status]));
  const sources = plugins.map((plugin): SourceLine => {
    const status = statuses.get(plugin.id);
    if (!status) {
      const state = reaches(plugin, reach) ? "off" : "unavailable";
      return { source: plugin.id, label: plugin.label, state, complete: false, jobs: 0, pages: { ...NO_PAGES }, errors: [] };
    }
    const { source, label, state, jobs, pages, cacheAgeMs, errors, note, filtered, quality } = status;
    const leftOut = note !== undefined || Boolean(filtered?.age || filtered?.role || filtered?.duplicates);
    return {
      source,
      label,
      state,
      complete: state === "ok" && !leftOut,
      jobs,
      pages,
      ...(cacheAgeMs === undefined ? {} : { cacheAgeMs }),
      errors,
      ...(note === undefined ? {} : { note }),
      ...(quality === undefined ? {} : { quality }),
    };
  });
  return { rows: result.jobs.map((job) => jobRow(job, labels, sites)), sources, ...(region ? { region } : {}), summaries: new Map(result.jobs.map((job) => [job.id, job])), openPositions: openPositionCounts(result) };
}

/** The sources a load with `options` runs. */
function runningSources({ plugins, enabled = isOfficial, reach = "browser" }: LoadRadarOptions): SourcePlugin[] {
  return plugins.filter((plugin) => enabled(plugin) && reaches(plugin, reach));
}

/**
 * Loads the full text of a job that a load with `options` returned, through the source of the job. The source is
 * configured as in that load (settings, search terms and credentials), so a source that needs a key loads its texts too.
 */
export function loadJobText(job: JobSummary, options: LoadRadarOptions): Promise<string> {
  const { companies, transport, cache, region, settings, credentials, searchSelection } = options;
  const running = runningSources(options);
  return loadDescriptionWith(job, {
    plugins: running,
    transport,
    config: radarConfig(companies, settings, running, credentials, searchSelection),
    ...(cache ? { cache } : {}),
    ...(region ? { region } : {}),
  });
}

/** Runs the enabled sources the transport can call for `companies` and returns what the radar shows. */
export async function loadRadar(options: LoadRadarOptions): Promise<RadarView> {
  const { plugins, companies, transport, cache, region, settings, now, credentials, searchSelection, reach = "browser" } = options;
  const running = runningSources(options);
  const result = await runSources(running, radarConfig(companies, settings, running, credentials, searchSelection), transport, {
    ...(cache ? { cache } : {}),
    ...(region ? { region } : {}),
    ...(now ? { now } : {}),
  });
  return radarView(plugins, result, region, reach);
}
