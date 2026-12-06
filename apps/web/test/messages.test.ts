import { describe, expect, it } from "vitest";
import { REGIONS, ROLE_PRESETS } from "@job-radar/core";
import { formatsFor } from "../src/i18n/formats.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe("English messages", () => {
  it.each([
    [0, "oldest cached data from this minute"],
    [5 * MINUTE_MS, "oldest cached data from 5 minutes ago"],
    [59 * MINUTE_MS + 50_000, "oldest cached data from 1 hour ago"],
    [2 * HOUR_MS, "oldest cached data from 2 hours ago"],
    [23 * HOUR_MS + 50 * MINUTE_MS, "oldest cached data from yesterday"],
    [3 * 24 * HOUR_MS, "oldest cached data from 3 days ago"],
  ])("words a cache age of %i ms as %j", (ms, text) => {
    expect(en.cacheAge(ms)).toBe(text);
  });

  it("counts jobs with the right plural", () => {
    expect([en.jobCount(1), en.jobCount(2), en.jobCount(1200)]).toEqual(["1 job", "2 jobs", "1,200 jobs"]);
  });
});

describe("English dates", () => {
  it("words a posting day in the English style, the same day in any time zone", () => {
    expect(en.day("2026-11-30")).toBe("Nov 30, 2026");
    expect(en.day("2026-01-01")).toBe("Jan 1, 2026");
  });

  it("returns a text that is no day as it is", () => {
    expect([en.day("soon"), en.day("2026-13-45"), en.day("")]).toEqual(["soon", "2026-13-45", ""]);
  });
});

describe("German messages", () => {
  it("formats numbers, plurals and dates the German way", () => {
    expect([de.jobCount(1), de.jobCount(2), de.jobCount(1200)]).toEqual(["1 Job", "2 Jobs", "1.200 Jobs"]);
    expect(de.jobCountOf(3, 1200)).toBe("3 von 1.200 Jobs");
    expect(de.day("2026-11-30")).toBe("30.11.2026");
    expect(de.filters.lastDays(30)).toBe("Letzte 30 Tage");
  });

  it.each([
    [5 * MINUTE_MS, "älteste zwischengespeicherte Daten: vor 5 Minuten"],
    [2 * HOUR_MS, "älteste zwischengespeicherte Daten: vor 2 Stunden"],
    [23 * HOUR_MS + 50 * MINUTE_MS, "älteste zwischengespeicherte Daten: gestern"],
  ])("words a cache age of %i ms as %j", (ms, text) => {
    expect(de.cacheAge(ms)).toBe(text);
  });

  it("has a German label for every generic region and role preset, not the English one it falls back to", () => {
    // Some labels are the same word in both languages ("Backend"): a changed English label must not change the German one.
    for (const region of REGIONS) expect(de.regionLabel({ ...region, label: "fallback" }), region.id).not.toBe("fallback");
    for (const preset of ROLE_PRESETS) expect(de.roleLabel({ ...preset, label: "fallback" }), preset.id).not.toBe("fallback");
  });

  it("keeps the label of a region or role the user defined", () => {
    expect(de.regionLabel({ id: "my-region", label: "My region", places: [] })).toBe("My region");
    expect(de.roleLabel({ id: "my-role", label: "My role", titlePatterns: [], searchTerms: [] })).toBe("My role");
  });

  it("says in both languages that jobs without a date stay", () => {
    expect(en.filters.ageHint).toMatch(/without a posting date stay/);
    expect(de.filters.ageHint).toMatch(/ohne Veröffentlichungsdatum bleiben/);
  });
});

describe("plural forms", () => {
  it("picks the form of the language's plural category, not only one and other", () => {
    const polish = formatsFor("pl");
    const forms = { one: "praca", few: "prace", many: "prac", other: "pracy" };
    expect([1, 2, 5, 22, 1.5].map((count) => polish.counted(count, forms))).toEqual(["1 praca", "2 prace", "5 prac", "22 prace", "1,5 pracy"]);
  });
});
