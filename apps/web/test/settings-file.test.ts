import type { SourcePlugin } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { exportCompanies } from "../src/company-list.js";
import { DEFAULT_RADAR_SETTINGS, type RadarSettings } from "../src/radar-settings.js";
import { exportSettings, importSettings } from "../src/settings-file.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY } from "./support/keyed-plugin.js";

const feed = fakeBoard("feed", "Feed", { settings: { maxAgeDays: { max: 60 } } });
const other = fakeBoard("other", "Other");
const plugins: SourcePlugin[] = [feed, other];

const settings = (change: Partial<RadarSettings> = {}): RadarSettings => ({ ...DEFAULT_RADAR_SETTINGS, ...change });

describe("exportSettings", () => {
  it("writes the per-source settings in the schema of the CLI's presets.json", () => {
    const text = exportSettings(settings({ sourceSettings: { feed: { maxAgeDays: 7, maxPages: 2 } } }));
    expect(JSON.parse(text)).toEqual({ sources: { feed: { maxAgeDays: 7, maxPages: 2 } } });
  });

  it("writes nothing but the allowlisted fields, whatever an object carries", () => {
    const tainted = settings({
      sourceSettings: { feed: { maxAgeDays: 7, apiKey: KEY, note: "applied last week" } as never },
      sources: ["feed"],
      freshnessHours: { feed: 3 },
      setupDone: true,
      // A careless caller that stored a key next to the settings.
      keys: { JOB_RADAR_FEED_API_KEY: KEY },
    } as Partial<RadarSettings>);
    const text = exportSettings(tainted);
    expect(JSON.parse(text)).toEqual({ sources: { feed: { maxAgeDays: 7 } } });
    expect(text).not.toContain(KEY);
  });

  it("leaves out sources without settings", () => {
    expect(JSON.parse(exportSettings(settings({ sourceSettings: { feed: {} } })))).toEqual({ sources: {} });
  });

  it("stays a file the CLI reads: an export is accepted by the importer and the company export stays a bare list", () => {
    const current = settings({ sourceSettings: { feed: { maxPages: 3 } } });
    expect(importSettings(settings(), plugins, exportSettings(current)).settings.sourceSettings).toEqual({ feed: { maxPages: 3 } });
    expect(JSON.parse(exportCompanies([{ system: "feed", slug: "acme" }]))).toEqual([{ system: "feed", slug: "acme" }]);
  });
});

describe("importSettings", () => {
  it("sets the settings of the sources in the file and keeps the others", () => {
    const current = settings({ sourceSettings: { other: { maxPages: 4 }, feed: { maxPages: 9 } }, sources: ["feed"], setupDone: true });
    const result = importSettings(current, plugins, JSON.stringify({ sources: { feed: { maxAgeDays: 30 } } }));
    expect(result.settings).toEqual({ ...current, sourceSettings: { other: { maxPages: 4 }, feed: { maxAgeDays: 30 } } });
    expect(result.sources).toBe(1);
    expect(result.ignored).toEqual([]);
  });

  it("ignores the keys of presets.json the web app has no equivalent for, and says so", () => {
    const text = JSON.stringify({ regions: [], roles: [], searchTerms: ["x"], sources: { feed: { maxPages: 2 } } });
    const result = importSettings(settings(), plugins, text);
    expect(result.settings.sourceSettings).toEqual({ feed: { maxPages: 2 } });
    expect(result.ignored).toEqual(["regions", "roles", "searchTerms"]);
  });

  it.each([
    ["text that is not JSON", "{oops", /not valid JSON/],
    ["a list", "[]", /Expected an object/],
    ["an unknown key", JSON.stringify({ apiKeys: {} }), /Unknown key "apiKeys"/],
    ["an unknown source", JSON.stringify({ sources: { nosuchsource: {} } }), /unknown source "nosuchsource"/],
    ["a value above the source's bound", JSON.stringify({ sources: { feed: { maxAgeDays: 61 } } }), /maxAgeDays must be at most 60, got 61/],
    ["a value below the lower bound", JSON.stringify({ sources: { feed: { maxPages: 0 } } }), /maxPages must be a whole number of at least 1/],
    ["an unknown setting", JSON.stringify({ sources: { feed: { apiKey: "x" } } }), /unknown setting "apiKey"/],
  ])("rejects %s", (_name, text, message) => {
    expect(() => importSettings(settings(), plugins, text)).toThrow(message);
  });
});
