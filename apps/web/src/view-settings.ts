import { WORK_MODELS, type WorkModel } from "@job-radar/core";
import { DEFAULT_FILTERS, type JobFilters } from "./job-filters.js";
import { DEFAULT_SORT, type SortKey, type SortState } from "./job-sort.js";
import { MARK_VIEWS, type MarkView } from "./mark-views.js";

/** What the browser's `localStorage` offers, so tests and other hosts can supply their own. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The filters, the sort order and the list of postings (open, interesting, …) the user chose. */
export interface ViewSettings {
  filters: JobFilters;
  sort: SortState;
  markView: MarkView;
  /** The id of the role variant that preset the filters; left out while none is selected. Choosing it never changes the variant, and changing a filter afterwards leaves it selected. */
  variantId?: string;
}

export const DEFAULT_VIEW: ViewSettings = { filters: DEFAULT_FILTERS, sort: DEFAULT_SORT, markView: "open" };

export const VIEW_STORAGE_KEY = "job-radar.web.view";

const SORT_KEYS: readonly SortKey[] = ["company", "title", "locations", "workModel", "posted", "compensation", "source"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function workModel(value: unknown): WorkModel | "" {
  return WORK_MODELS.find((model) => model === value) ?? "";
}

/** The selected sources: a list of ids, or the single id that earlier versions stored as `source`. */
function sourcesFrom(value: Record<string, unknown>): string[] {
  const { sources, source } = value;
  if (Array.isArray(sources)) return [...new Set(sources.filter((id): id is string => typeof id === "string" && id !== ""))];
  return typeof source === "string" && source !== "" ? [source] : [];
}

function filtersFrom(value: unknown): JobFilters {
  if (!isRecord(value)) return DEFAULT_FILTERS;
  const { maxAgeDays, salaryGiven, roles } = value;
  return {
    region: text(value["region"], DEFAULT_FILTERS.region),
    workModel: workModel(value["workModel"]),
    roles: Array.isArray(roles) ? roles.filter((id): id is string => typeof id === "string") : [],
    text: text(value["text"], ""),
    department: text(value["department"], ""),
    employmentType: text(value["employmentType"], ""),
    maxAgeDays: typeof maxAgeDays === "number" && Number.isInteger(maxAgeDays) && maxAgeDays >= 0 ? maxAgeDays : 0,
    salaryGiven: typeof salaryGiven === "boolean" ? salaryGiven : false,
    sources: sourcesFrom(value),
    company: text(value["company"], ""),
  };
}

function sortFrom(value: unknown): SortState {
  if (!isRecord(value)) return DEFAULT_SORT;
  const key = SORT_KEYS.find((candidate) => candidate === value["key"]);
  if (key === undefined) return DEFAULT_SORT;
  return { key, direction: value["direction"] === "desc" ? "desc" : "asc" };
}

/** The saved view settings; the defaults for anything missing, unreadable or invalid. Never throws. */
export function loadViewSettings(storage: KeyValueStore | undefined): ViewSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage?.getItem(VIEW_STORAGE_KEY) ?? "null");
  } catch {
    return DEFAULT_VIEW;
  }
  if (!isRecord(parsed)) return DEFAULT_VIEW;
  const { variantId } = parsed;
  return {
    filters: filtersFrom(parsed["filters"]),
    sort: sortFrom(parsed["sort"]),
    markView: MARK_VIEWS.find((view) => view === parsed["markView"]) ?? "open",
    ...(typeof variantId === "string" && variantId !== "" ? { variantId } : {}),
  };
}

/** Saves the view settings; a missing or failing storage only means they are not kept. Returns whether they were saved. */
export function saveViewSettings(storage: KeyValueStore | undefined, view: ViewSettings): boolean {
  try {
    if (!storage) return false;
    storage.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
    return true;
  } catch {
    // Private mode or a full storage: the view works, it just starts from the defaults next time.
    return false;
  }
}
