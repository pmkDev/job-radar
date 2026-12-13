import { JobRadarError, parseDemotionPatterns, type DemotionPattern } from "@job-radar/core";
import type { KeyValueStore } from "./view-settings.js";

export const DEMOTION_PATTERNS_STORAGE_KEY = "job-radar.web.demotion-patterns";

/** The user's demotion patterns as stored; `list` is undefined when none was stored yet, and `problem` says why a stored list could not be read. */
export interface StoredDemotionPatterns {
  list?: DemotionPattern[];
  problem?: string;
}

/** The stored demotion patterns. Never throws: a list that cannot be read is reported in `problem`, and the stored text stays untouched. */
export function loadDemotionPatterns(storage: KeyValueStore | undefined): StoredDemotionPatterns {
  let text: string | null;
  try {
    text = storage?.getItem(DEMOTION_PATTERNS_STORAGE_KEY) ?? null;
  } catch {
    return { problem: "browser storage is blocked" };
  }
  if (text === null) return {};
  try {
    return { list: parseDemotionPatterns(JSON.parse(text)) };
  } catch (error) {
    return { problem: error instanceof SyntaxError ? "the stored text is not valid JSON" : error instanceof Error ? error.message : String(error) };
  }
}

/** Stores the list after checking it again. Throws `INVALID_CONFIG` for a list that does not pass the check, without storage or when it is full. */
export function saveDemotionPatterns(storage: KeyValueStore | undefined, list: readonly DemotionPattern[]): void {
  const checked = parseDemotionPatterns(JSON.parse(JSON.stringify(list)));
  try {
    if (!storage) throw new Error("no browser storage");
    storage.setItem(DEMOTION_PATTERNS_STORAGE_KEY, JSON.stringify(checked));
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", "The demotion patterns cannot be saved: browser storage is not available or full", { cause: error });
  }
}
