import { earliestDate, inRegion, matchesRole, REGIONS, ROLE_PRESETS, type RegionDefinition, type RolePreset, type WorkModel } from "@job-radar/core";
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
  /** Only jobs posted within this many days; 0 for any age. Jobs without a date stay, as in the core runner. */
  maxAgeDays: number;
  /** Only jobs that state a salary. */
  salaryGiven: boolean;
  /** The ids of the sources whose jobs stay; empty for every source. */
  sources: string[];
  /** The company whose jobs stay, matched loosely (see `matchesCompany`); empty for every company. */
  company: string;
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
  sources: [],
  company: "",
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

/** The posting-age windows the age filter offers, in days. */
export const AGE_WINDOWS: readonly number[] = [7, 30, 90];

/** Lower case without accents, so that "Zürich" is found by "zurich". */
function fold(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/**
 * Whether a job's company is the chosen one, loosely: lower case without accents, and equal or one name starting
 * with the other followed by a space ("Acme" matches "Acme Inc.", not "Acmesoft").
 */
export function matchesCompany(company: string, chosen: string): boolean {
  const a = fold(company).trim();
  const b = fold(chosen).trim();
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

/** The rows that pass every filter, in their order. */
export function filterJobs(rows: readonly JobRow[], filters: JobFilters, context: FilterContext): JobRow[] {
  const { now, regions = REGIONS, roles = ROLE_PRESETS } = context;
  const region = regions.find(({ id }) => id === filters.region);
  const presets = roles.filter(({ id }) => filters.roles.includes(id));
  const words = fold(filters.text).split(/\s+/).filter((word) => word !== "");
  const company = filters.company.trim();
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
    if (earliest !== undefined && row.postedOn !== undefined && row.postedOn < earliest) return false;
    if (filters.salaryGiven && row.compensation === undefined) return false;
    if (filters.sources.length > 0 && !filters.sources.includes(row.sourceId)) return false;
    if (company !== "" && !matchesCompany(row.company, company)) return false;
    return true;
  });
}

/** A company of the loaded jobs and how many jobs it has. */
export interface CompanyCount {
  name: string;
  jobs: number;
}

/** The most suggestions the company field shows. */
export const MAX_COMPANY_SUGGESTIONS = 8;

/** The companies of `rows` whose name contains `query` (case and accents ignored), most jobs first, at most `MAX_COMPANY_SUGGESTIONS`; none for a blank query. Spellings that differ only in case or accents count as one company. */
export function suggestCompanies(rows: readonly JobRow[], query: string): CompanyCount[] {
  const wanted = fold(query).trim();
  if (wanted === "") return [];
  const counts = new Map<string, CompanyCount>();
  for (const { company } of rows) {
    const key = fold(company).trim();
    if (key === "" || !key.includes(wanted)) continue;
    const known = counts.get(key);
    if (known) known.jobs += 1;
    else counts.set(key, { name: company.trim(), jobs: 1 });
  }
  return [...counts.values()].sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name, "en")).slice(0, MAX_COMPANY_SUGGESTIONS);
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

/**
 * The filters with every choice the controls do not offer cleared (a department the jobs do not have, a
 * region that is not known, an age that is no window), so that stored filters never hide jobs invisibly.
 */
export function effectiveFilters(filters: JobFilters, options: FilterOptions, regions: readonly RegionDefinition[] = REGIONS): JobFilters {
  return {
    ...filters,
    region: regions.some(({ id }) => id === filters.region) ? filters.region : "",
    maxAgeDays: AGE_WINDOWS.includes(filters.maxAgeDays) ? filters.maxAgeDays : 0,
    department: options.departments.includes(filters.department) ? filters.department : "",
    employmentType: options.employmentTypes.includes(filters.employmentType) ? filters.employmentType : "",
    sources: filters.sources.filter((source) => options.sources.some(({ id }) => id === source)),
  };
}

/** A filter that narrows the list right now and that the user can remove on its own. */
export type ActiveFilter = "region" | "workModel" | "text" | "department" | "employmentType" | "maxAgeDays" | "salaryGiven" | "sources" | "company";

/**
 * The filters that narrow the list, in the order of the controls. Roles are not listed: each role button is
 * pressed while it applies and removes itself when pressed again.
 */
export function activeFilters(filters: JobFilters): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  if (filters.text.trim() !== "") active.push("text");
  if (filters.company.trim() !== "") active.push("company");
  if (filters.region !== "") active.push("region");
  if (filters.workModel !== "") active.push("workModel");
  if (filters.department !== "") active.push("department");
  if (filters.employmentType !== "") active.push("employmentType");
  if (filters.maxAgeDays > 0) active.push("maxAgeDays");
  if (filters.salaryGiven) active.push("salaryGiven");
  if (filters.sources.length > 0) active.push("sources");
  return active;
}

/** The filters without `filter`; every other filter stays as it is. */
export function clearFilter(filters: JobFilters, filter: ActiveFilter): JobFilters {
  switch (filter) {
    case "workModel":
      return { ...filters, workModel: "" };
    case "maxAgeDays":
      return { ...filters, maxAgeDays: 0 };
    case "salaryGiven":
      return { ...filters, salaryGiven: false };
    case "sources":
      return { ...filters, sources: [] };
    default:
      return { ...filters, [filter]: "" };
  }
}

/** The sources with `source` added to the selection, or removed from it when it is selected; the other sources stay as they are. */
export function toggleSource(sources: readonly string[], source: string): string[] {
  return sources.includes(source) ? sources.filter((selected) => selected !== source) : [...sources, source];
}
