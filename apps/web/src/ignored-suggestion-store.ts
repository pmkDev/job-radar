import { JobRadarError } from "@job-radar/core";
import type { KeyValueStore } from "./view-settings.js";

export const IGNORED_SUGGESTIONS_STORAGE_KEY = "job-radar.web.ignored-pattern-suggestions";

/** The most keys kept; the oldest go first. A key is a few patterns, so the list stays small. */
const MAX_IGNORED = 500;

/** The keys of the suggestions the user ignored (see `patternSetKey`), as a list of strings. Fails with `INVALID_CONFIG` for anything else. */
export function parseIgnoredSuggestions(input: unknown): string[] {
  if (!Array.isArray(input) || input.some((key) => typeof key !== "string" || key === "" || key.length > 1000)) throw new JobRadarError("INVALID_CONFIG", "The ignored suggestions must be a list of non-empty texts");
  return [...new Set(input as string[])].slice(-MAX_IGNORED);
}

/** The ignored suggestion keys; empty when none were stored, and `problem` says why a stored list could not be read (the stored text stays untouched). */
export function loadIgnoredSuggestions(storage: KeyValueStore | undefined): { keys: string[]; problem?: string } {
  let text: string | null;
  try {
    text = storage?.getItem(IGNORED_SUGGESTIONS_STORAGE_KEY) ?? null;
  } catch {
    return { keys: [], problem: "browser storage is blocked" };
  }
  if (text === null) return { keys: [] };
  try {
    return { keys: parseIgnoredSuggestions(JSON.parse(text)) };
  } catch (error) {
    return { keys: [], problem: error instanceof SyntaxError ? "the stored text is not valid JSON" : error instanceof Error ? error.message : String(error) };
  }
}

/** Stores the list. Throws `INVALID_CONFIG` without storage or when it is full. */
export function saveIgnoredSuggestions(storage: KeyValueStore | undefined, keys: readonly string[]): void {
  const checked = parseIgnoredSuggestions([...keys]);
  try {
    if (!storage) throw new Error("no browser storage");
    storage.setItem(IGNORED_SUGGESTIONS_STORAGE_KEY, JSON.stringify(checked));
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", "The ignored suggestions cannot be saved: browser storage is not available or full", { cause: error });
  }
}
