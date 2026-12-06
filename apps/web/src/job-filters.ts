import { inRegion, matchesRole, REGIONS, ROLE_PRESETS, type RegionDefinition, type RolePreset, type WorkModel } from "@job-radar/core";
import type { JobRow } from "./radar.js";

/** What the user narrows the job list to. An empty value, 0 or false leaves that aspect open. */
export interface JobFilters {
  /** The id of a region; empty for jobs anywhere. */
  region: string;
  workModel: WorkModel | "";
  /** The ids of role presets; a job matching any of them stays. Empty for every role. */
  roles: string[];
  /** Words that must all appear in the title, department or team. */
  text: string;
  department: string;
  employmentType: string;
  /** Only jobs posted within this many days; 0 for any age. Jobs without a date never pass. */
  maxAgeDays: number;
  /** Only jobs that state a salary. */
  salaryGiven: boolean;
  /** A source id; empty for every source. */
  source: string;
}

/** DACH plus remote jobs open to Europe or worldwide, and nothing else restricted. */
export const DEFAULT_FILTERS: JobFilters = {
  region: "dach-or-remote",
  workModel: "",
  roles: [],
  text: "",
  department: "",
  employmentType: "",
  maxAgeDays: 0,
  salaryGiven: false,
  source: "",
};

/** What a filter run needs besides the filters. */
export interface FilterContext {
  /** The clock for the posting age, in milliseconds. */
  now: number;
  /** The regions the region filter knows; defaults to the generic ones. */
  regions?: readonly RegionDefinition[];
  /** The role presets the role filter knows; defaults to the generic ones. */
  roles?: readonly RolePreset[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Lower case without accents, so that "Zürich" is found by "zurich". */
function fold(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/** The earliest `YYYY-MM-DD` date that is within `days` of `now` (UTC). */
function earliestDate(now: number, days: number): string {
  return new Date(now - days * DAY_MS).toISOString().slice(0, 10);
}

/** The rows that pass every filter, in their order. */
export function filterJobs(rows: readonly JobRow[], filters: JobFilters, context: FilterContext): JobRow[] {
  const { now, regions = REGIONS, roles = ROLE_PRESETS } = context;
  const region = regions.find(({ id }) => id === filters.region);
  const presets = roles.filter(({ id }) => filters.roles.includes(id));
  const words = fold(filters.text).split(/\s+/).filter((word) => word !== "");
  const earliest = filters.maxAgeDays > 0 ? earliestDate(now, filters.maxAgeDays) : undefined;
  return rows.filter((row) => {
    if (region && !inRegion(row, region)) return false;
    if (filters.workModel !== "" && row.workModel !== filters.workModel) return false;
    if (presets.length > 0 && !matchesRole(row.title, presets)) return false;
    if (words.length > 0) {
      const haystack = fold([row.title, row.department, row.team].filter(Boolean).join(" "));
      if (!words.every((word) => haystack.includes(word))) return false;
    }
    if (filters.department !== "" && row.department !== filters.department) return false;
    if (filters.employmentType !== "" && row.employmentType !== filters.employmentType) return false;
    if (earliest !== undefined && (row.postedOn === undefined || row.postedOn < earliest)) return false;
    if (filters.salaryGiven && row.compensation === undefined) return false;
    if (filters.source !== "" && row.sourceId !== filters.source) return false;
    return true;
  });
}

/** The values the choice-based filters offer for a list of jobs. */
export interface FilterOptions {
  departments: string[];
  employmentTypes: string[];
  sources: { id: string; label: string }[];
}

function sortedUnique(values: Iterable<string | undefined>): string[] {
  return [...new Set([...values].filter((value): value is string => value !== undefined))].sort((a, b) => a.localeCompare(b, "en"));
}

/** The departments, employment types and sources that occur in `rows`, each once and sorted. */
export function filterOptions(rows: readonly JobRow[]): FilterOptions {
  const sources = new Map(rows.map(({ sourceId, source }) => [sourceId, source]));
  return {
    departments: sortedUnique(rows.map(({ department }) => department)),
    employmentTypes: sortedUnique(rows.map(({ employmentType }) => employmentType)),
    sources: [...sources].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, "en")),
  };
}

/** The filters with every choice the jobs do not offer cleared, so that stored filters never hide all jobs invisibly. */
export function effectiveFilters(filters: JobFilters, options: FilterOptions): JobFilters {
  return {
    ...filters,
    department: options.departments.includes(filters.department) ? filters.department : "",
    employmentType: options.employmentTypes.includes(filters.employmentType) ? filters.employmentType : "",
    source: options.sources.some(({ id }) => id === filters.source) ? filters.source : "",
  };
}
