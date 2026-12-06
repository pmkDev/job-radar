import type { RegionDefinition, RolePreset } from "@job-radar/core";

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

const markActions = {
  interesting: "Mark interesting",
  applied: "Mark applied",
  hidden: "Mark hidden",
};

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
  /** "3 of 10 jobs" while filters hide some. */
  jobCountOf: (shown: number, total: number) => `${numbers.format(shown)} of ${counted(total, "job", "jobs")}`,
  noJobs: "No jobs yet.",
  noJobsMatch: "No job matches these filters.",
  /** The generic regions and role presets are translated here; a user's own keep their label. */
  regionLabel: (region: RegionDefinition) => region.label,
  roleLabel: (preset: RolePreset) => preset.label,
  filters: {
    label: "Filters",
    region: "Region",
    anyRegion: "Anywhere",
    roles: "Role",
    text: "Title or team contains",
    workModel: "Work model",
    anyWorkModel: "Any",
    department: "Department",
    anyDepartment: "All departments",
    employmentType: "Employment type",
    anyEmploymentType: "All types",
    age: "Posted",
    anyAge: "Any time",
    lastDays: (days: number) => `Last ${numbers.format(days)} days`,
    salaryGiven: "Only with salary",
    source: "Source",
    anySource: "All sources",
    reset: "Reset filters",
  },
  marks: {
    /** The label of the group of list buttons. */
    views: "Postings",
    viewNames: {
      open: "Open",
      interesting: "Interesting",
      applied: "Applied",
      hidden: "Hidden",
      all: "All",
    },
    actions: markActions,
    /** The accessible name of a mark button: it names the posting, because every row has the same three buttons. */
    actionOn: (kind: "interesting" | "applied" | "hidden", posting: { title: string; company: string }) =>
      `${markActions[kind]}: ${posting.title} at ${posting.company}`,
    appliedOn: "Applied on",
    gone: "No longer advertised",
    emptyList: "Nothing in this list yet.",
    loadFailed: (message: string) => `Your marks could not be read and stay untouched: ${message}`,
    saveFailed: (message: string) => `Your marks could not be saved: ${message}`,
  },
  sourcesLabel: "Sources",
  columns: {
    company: "Company",
    title: "Title",
    locations: "Locations",
    workModel: "Work model",
    compensation: "Salary",
    posted: "Posted",
    source: "Source",
    link: "Link",
    mark: "Mark",
  },
  openPosting: "Open posting",
  /** Shown in the date column of a job without a posting date. */
  noDate: "no date",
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
