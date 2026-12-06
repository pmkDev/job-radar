import { JobRadarError, type SourcePlugin } from "@job-radar/core";
import type { KeyValueStore } from "./view-settings.js";

/**
 * Where API keys live: this one entry of the browser's `localStorage`, by the name of their environment
 * variable (`JOB_RADAR_BA_API_KEY`), as the CLI names them. Nothing else stores a key, and no export,
 * cache entry, status or message carries one.
 */
export const KEYS_STORAGE_KEY = "job-radar.web.keys";

/** The stored keys by variable name; empty for anything missing or unreadable. Never throws. */
export function loadKeys(storage: KeyValueStore | undefined): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEYS_STORAGE_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== ""));
  } catch {
    return {};
  }
}

/** Stores the keys. Throws `INVALID_CONFIG` without storage or when it is full; the message never holds a key. */
export function saveKeys(storage: KeyValueStore | undefined, keys: Readonly<Record<string, string>>): void {
  try {
    if (!storage) throw new Error("no browser storage");
    storage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    throw new JobRadarError("INVALID_CONFIG", "The keys cannot be saved: browser storage is not available or full");
  }
}

/** The names of the variables the plugins declare a credential for. */
export function declaredKeyNames(plugins: readonly SourcePlugin[]): Set<string> {
  return new Set(plugins.flatMap(({ credentials }) => credentials.map(({ envVar }) => envVar)));
}
