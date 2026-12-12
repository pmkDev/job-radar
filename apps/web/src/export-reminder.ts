import type { KeyValueStore } from "./view-settings.js";

/** Where the time of the last export is kept: its own entry, not part of the export. */
export const LAST_EXPORT_STORAGE_KEY = "job-radar.web.last-export";

/** How long after an export the app reminds the user to export again: 14 days. */
export const EXPORT_REMINDER_DAYS = 14;

const DAY_MS = 86_400_000;

/** When the last export of all data was made, in milliseconds; undefined when none was or the entry is unreadable. Never throws. */
export function loadLastExport(storage: KeyValueStore | undefined): number | undefined {
  try {
    const value = Number(storage?.getItem(LAST_EXPORT_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Notes that an export was made at `now`; a missing or full storage only means the reminder stays. */
export function saveLastExport(storage: KeyValueStore | undefined, now: number): void {
  try {
    storage?.setItem(LAST_EXPORT_STORAGE_KEY, String(now));
  } catch {
    // Private mode or a full storage: the reminder keeps showing, which is the safe side.
  }
}

/**
 * Whether to remind the user to export: there is a stored profile (nothing to lose before) and the last export is
 * more than 14 days ago or there was none.
 */
export function exportReminderDue({ hasProfile, lastExport, now }: { hasProfile: boolean; lastExport: number | undefined; now: number }): boolean {
  if (!hasProfile) return false;
  return lastExport === undefined || now - lastExport > EXPORT_REMINDER_DAYS * DAY_MS;
}
