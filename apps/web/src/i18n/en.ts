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
  companies: {
    open: "Companies",
    title: "Your companies",
    count: (count: number) => counted(count, "company", "companies"),
    empty: "No companies on your list yet.",
    remove: (name: string) => `Remove ${name}`,
    find: "Find a company",
    findHint: "A name, a slug or the address of a job board",
    findButton: "Find",
    searching: "Searching …",
    noBoards: (query: string) => `No board with open jobs found for "${query}".`,
    openJobs: (count: number) => counted(count, "open job", "open jobs"),
    add: (name: string) => `Add ${name}`,
    added: "On your list",
    someFailed: (count: number) => `${counted(count, "board", "boards")} could not be checked, so a board may be missing here.`,
    findFailed: (message: string) => `The search failed: ${message}`,
    notSaved: (message: string) => `The company list could not be saved: ${message}`,
    unreadable: (message: string) => `Your company list could not be read and stays untouched; the starter list is shown: ${message}`,
    export: "Export",
    import: "Import",
    importHint: "Adds the companies of a file in the format of the CLI's companies.json; exports never contain API keys.",
    imported: (added: number, skipped: number) =>
      `${counted(added, "company", "companies")} added, ${numbers.format(skipped)} already on the list.`,
    importNotSaved: (added: number) => `${counted(added, "company", "companies")} added for this visit only: your stored company list could not be read and stays untouched.`,
    fileUnreadable: "The file could not be read.",
    importFailed: (message: string) => `The file could not be imported: ${message}`,
  },
  sourcesLabel: "Sources",
  footer: {
    title: "Sources and terms",
    note: "Jobs link to the original posting, unchanged. Each source's terms apply; you are responsible for complying with them.",
    terms: "Terms",
    /** Only where the repository documents that a source's terms were not (fully) reviewed. */
    termsCheck: {
      "not-checked": "terms not yet checked",
      "not-in-detail": "terms not checked in detail",
    },
  },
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
  /** The title of the link of an aggregator's name in the source column. */
  openSource: (label: string) => `Visit ${label}`,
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
