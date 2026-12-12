import { describe, expect, it } from "vitest";
import { exportReminderDue, LAST_EXPORT_STORAGE_KEY, loadLastExport, saveLastExport } from "../src/export-reminder.js";
import { memoryStorage } from "./support/memory-storage.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 6, 12);

describe("exportReminderDue", () => {
  it("is due when a profile is stored and nothing was ever exported", () => {
    expect(exportReminderDue({ hasProfile: true, lastExport: undefined, now: NOW })).toBe(true);
  });

  it("is not due within 14 days of an export, and due after them", () => {
    expect(exportReminderDue({ hasProfile: true, lastExport: NOW - 14 * DAY, now: NOW })).toBe(false);
    expect(exportReminderDue({ hasProfile: true, lastExport: NOW - 14 * DAY - 1, now: NOW })).toBe(true);
    expect(exportReminderDue({ hasProfile: true, lastExport: NOW - 1000, now: NOW })).toBe(false);
  });

  it("is never due while there is no stored profile", () => {
    expect(exportReminderDue({ hasProfile: false, lastExport: undefined, now: NOW })).toBe(false);
    expect(exportReminderDue({ hasProfile: false, lastExport: NOW - 99 * DAY, now: NOW })).toBe(false);
  });
});

describe("the time of the last export", () => {
  it("is kept and read back, and unknown before the first export", () => {
    const storage = memoryStorage();
    expect(loadLastExport(storage)).toBeUndefined();
    saveLastExport(storage, NOW);
    expect(loadLastExport(storage)).toBe(NOW);
  });

  it("reads an unreadable entry, and no storage, as no export", () => {
    expect(loadLastExport(memoryStorage({ [LAST_EXPORT_STORAGE_KEY]: "yesterday" }))).toBeUndefined();
    expect(loadLastExport(undefined)).toBeUndefined();
    expect(() => saveLastExport({ getItem: () => null, setItem: () => { throw new Error("full"); } }, NOW)).not.toThrow();
  });
});
