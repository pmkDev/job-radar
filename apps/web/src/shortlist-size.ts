import { DEFAULT_SHORTLIST_SIZE } from "@job-radar/core";
import type { KeyValueStore } from "./view-settings.js";

/**
 * The most postings a shortlist can show, and how many a run keeps per variant: a run keeps this many, the setting
 * only decides how many of them the view shows, so that a longer list needs no new run.
 */
export const MAX_SHORTLIST_SIZE = 200;

export const SHORTLIST_SIZE_STORAGE_KEY = "job-radar.web.shortlist-size";

/** Why a typed length is refused. */
export type ShortlistSizeProblem = "empty" | "not-whole" | "range";

/** A typed length: the whole number of 1 to `MAX_SHORTLIST_SIZE` it says, or why it is refused. */
export function parseShortlistSize(text: string): { size: number } | { problem: ShortlistSizeProblem } {
  const trimmed = text.trim();
  if (trimmed === "") return { problem: "empty" };
  if (!/^\d+$/.test(trimmed)) return { problem: "not-whole" };
  const size = Number(trimmed);
  return size >= 1 && size <= MAX_SHORTLIST_SIZE ? { size } : { problem: "range" };
}

/** The saved length; the default (50) for anything missing, unreadable or invalid. Never throws. */
export function loadShortlistSize(storage: KeyValueStore | undefined): number {
  try {
    const saved = storage?.getItem(SHORTLIST_SIZE_STORAGE_KEY);
    const parsed = saved === null || saved === undefined ? undefined : parseShortlistSize(saved);
    return parsed !== undefined && "size" in parsed ? parsed.size : DEFAULT_SHORTLIST_SIZE;
  } catch {
    return DEFAULT_SHORTLIST_SIZE;
  }
}

/** Saves the length; a missing or failing storage only means it is not kept. Returns whether it was saved. */
export function saveShortlistSize(storage: KeyValueStore | undefined, size: number): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SHORTLIST_SIZE_STORAGE_KEY, String(size));
    return true;
  } catch {
    return false;
  }
}
