import { JobRadarError } from "@job-radar/core";
import { parseCompanyList, type CompanyEntry } from "@job-radar/sources";
import { exportCompanies } from "./company-list.js";
import type { KeyValueStore } from "./view-settings.js";

export const COMPANIES_STORAGE_KEY = "job-radar.web.companies";

/** The user's company list as stored; `list` is undefined when none was stored yet, and `problem` says why a stored list could not be read. */
export interface StoredCompanies {
  list?: CompanyEntry[];
  problem?: string;
}

/** The stored company list. Never throws: a list that cannot be read is reported in `problem`. */
export function loadCompanies(storage: KeyValueStore | undefined): StoredCompanies {
  let text: string | null;
  try {
    text = storage?.getItem(COMPANIES_STORAGE_KEY) ?? null;
  } catch {
    return { problem: "browser storage is blocked" };
  }
  if (text === null) return {};
  try {
    return { list: parseCompanyList(JSON.parse(text)) };
  } catch (error) {
    return { problem: error instanceof SyntaxError ? "the stored text is not valid JSON" : error instanceof Error ? error.message : String(error) };
  }
}

/** Stores the company list in the schema of `companies.json`. Throws `INVALID_CONFIG` without storage or when it is full. */
export function saveCompanies(storage: KeyValueStore | undefined, list: readonly CompanyEntry[]): void {
  try {
    if (!storage) throw new Error("no browser storage");
    storage.setItem(COMPANIES_STORAGE_KEY, exportCompanies(list));
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", "The company list cannot be saved: browser storage is not available or full", { cause: error });
  }
}
