const numbers = new Intl.NumberFormat("en");
const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const plural = new Intl.PluralRules("en");

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;

/** `count` with the singular or plural noun. */
function counted(count: number, one: string, other: string): string {
  return `${numbers.format(count)} ${plural.select(count) === "one" ? one : other}`;
}

/** How long ago, in the largest unit that fits after rounding: minutes, hours or days. */
function ago(ms: number): string {
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  const hours = Math.round(ms / HOUR_MS);
  if (hours < 24) return relativeTime.format(-hours, "hour");
  return relativeTime.format(-Math.round(ms / DAY_MS), "day");
}

/**
 * The English UI texts, the source of truth for every language: another language is a dictionary of
 * type `Messages`, so the type checker reports every text it misses.
 */
export const en = {
  appTitle: "job-radar",
  refresh: "Refresh",
  loading: "Loading jobs …",
  loadFailed: (message: string) => `Could not load jobs: ${message}`,
  jobCount: (count: number) => counted(count, "job", "jobs"),
  noJobs: "No jobs yet.",
  sourcesLabel: "Sources",
  columns: {
    company: "Company",
    title: "Title",
    locations: "Locations",
    workModel: "Work model",
    posted: "Posted",
    source: "Source",
    link: "Link",
  },
  openPosting: "Open posting",
  workModels: {
    remote: "Remote",
    hybrid: "Hybrid",
    "on-site": "On-site",
    unknown: "Not stated",
  },
  sourceStates: {
    ok: "ok",
    partial: "partly failed",
    error: "failed",
    skipped: "skipped",
    off: "off",
    unavailable: "not available in the browser",
  },
  pageOrigins: {
    loaded: (count: number) => `${numbers.format(count)} loaded`,
    unchanged: (count: number) => `${numbers.format(count)} unchanged`,
    cache: (count: number) => `${numbers.format(count)} from cache`,
    old: (count: number) => `${numbers.format(count)} old state`,
  },
  cacheAge: (ms: number) => `oldest cached data from ${ago(ms)}`,
};

export type Messages = typeof en;
