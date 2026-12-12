import { jobSummary, type SourcePlugin } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { loadRadar } from "../src/radar.js";
import { DEFAULT_RADAR_SETTINGS, loadRadarSettings, radarOptionsOf, runSettingsOf, saveRadarSettings, SETTINGS_STORAGE_KEY, type RadarSettings } from "../src/radar-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY, keyedAggregator, keyedTransport } from "./support/keyed-plugin.js";
import { memoryStorage } from "./support/memory-storage.js";

const board = fakeBoard("fakeboard", "Fake Board");
const unofficial = fakeBoard("shady", "Shady Board", { official: false });
// The Bundesagentur's id: the core searches it only with the chosen roles. A fake with CORS, so that it runs in a test.
const ba = keyedAggregator("ba", "Fake BA", { official: false });
const jobicy = keyedAggregator("jobicy", "Fake Jobicy", { credentials: [], skip: () => undefined });
const plugins: SourcePlugin[] = [board, unofficial, ba, jobicy];

const settings = (change: Partial<RadarSettings> = {}): RadarSettings => ({ ...DEFAULT_RADAR_SETTINGS, ...change });

describe("radar settings storage", () => {
  it("round-trips the settings", () => {
    const storage = memoryStorage();
    const saved = settings({ sources: ["fakeboard", "ba"], sourceSettings: { ba: { maxAgeDays: 7, maxPages: 2 } }, freshnessHours: { fakeboard: 12 }, setupDone: true, noAnswerDays: 45 });
    expect(saveRadarSettings(storage, saved)).toBe(true);
    expect(loadRadarSettings(storage)).toEqual(saved);
  });

  it.each([
    ["nothing stored", undefined],
    ["text that is not JSON", "{oops"],
    ["a list", "[]"],
    ["settings of the wrong type", JSON.stringify({ sources: "all", sourceSettings: { ba: { maxPages: 0 } }, freshnessHours: { a: -1, b: 1.5, c: 9999, d: "x" }, setupDone: "yes" })],
  ])("starts from the defaults for %s", (_name, stored) => {
    const storage = memoryStorage(stored === undefined ? {} : { [SETTINGS_STORAGE_KEY]: stored });
    expect(loadRadarSettings(storage)).toEqual(DEFAULT_RADAR_SETTINGS);
  });

  it("keeps the no-answer period at 30 days until the user chooses another", () => {
    expect(DEFAULT_RADAR_SETTINGS.noAnswerDays).toBe(30);
    expect(loadRadarSettings(memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })).noAnswerDays).toBe(30);
  });

  it.each([0, -3, 2.5, "30", null, 1e999])("falls back to 30 days for the stored period %j", (stored) => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: `{"noAnswerDays":${stored === 1e999 ? "1e999" : JSON.stringify(stored)}}` });
    expect(loadRadarSettings(storage).noAnswerDays).toBe(30);
  });

  it("reports that settings were not saved without a usable storage", () => {
    expect(saveRadarSettings(undefined, DEFAULT_RADAR_SETTINGS)).toBe(false);
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(saveRadarSettings(full, DEFAULT_RADAR_SETTINGS)).toBe(false);
  });
});

describe("run settings", () => {
  it("turns on the official sources until the user chooses", () => {
    expect(runSettingsOf(plugins, settings(), {}, []).enabled).toEqual(["fakeboard", "jobicy"]);
    expect(runSettingsOf(plugins, settings({ sources: ["shady"] }), {}, []).enabled).toEqual(["shady"]);
  });

  it("converts the freshness windows to milliseconds", () => {
    expect(runSettingsOf(plugins, settings({ freshnessHours: { fakeboard: 3 } }), {}, []).freshnessMs).toEqual({ fakeboard: 3 * 3_600_000 });
  });

  it("gives Remotive a 6-hour window, which asks for few requests, until the user sets one", () => {
    const remotive = keyedAggregator("remotive", "Fake Remotive", { credentials: [], skip: () => undefined });
    expect(runSettingsOf([...plugins, remotive], settings(), {}, []).freshnessMs).toEqual({ remotive: 6 * 3_600_000 });
    expect(runSettingsOf([...plugins, remotive], settings({ freshnessHours: { remotive: 1 } }), {}, []).freshnessMs).toEqual({ remotive: 3_600_000 });
  });

  it("passes the chosen roles only while a source that searches by role is on, so that the role filter does not reload the radar otherwise", () => {
    expect(runSettingsOf(plugins, settings(), {}, ["backend"]).roles).toEqual([]);
    expect(runSettingsOf(plugins, settings({ sources: ["ba"] }), {}, ["backend"]).roles).toEqual(["backend"]);
  });
});

describe("loading with settings", () => {
  const companies = [{ system: "fakeboard", slug: "acme" }];
  const load = async (run: Parameters<typeof runSettingsOf>[1], keys: Record<string, string>, roles: string[]) => {
    const { transport, sent } = keyedTransport();
    const options = radarOptionsOf(plugins, runSettingsOf(plugins, run, keys, roles));
    const view = await loadRadar({ plugins, companies, transport, ...options });
    return { view, sent };
  };
  const baTerms = (sent: { url: string }[]) => sent.filter(({ url }) => url.startsWith("https://ba.invalid")).map(({ url }) => new URL(url).searchParams.get("q"));

  it("searches the Bundesagentur with one broad term when no role is chosen", async () => {
    const { sent } = await load(settings({ sources: ["ba"] }), { JOB_RADAR_BA_API_KEY: KEY }, []);
    expect(baTerms(sent)).toEqual(["Software"]);
  });

  it("searches the Bundesagentur with the terms of the chosen roles only", async () => {
    const { sent } = await load(settings({ sources: ["ba"] }), { JOB_RADAR_BA_API_KEY: KEY }, ["product"]);
    expect(baTerms(sent)).toEqual(["Product Manager", "Product Owner"]);
  });

  it("leaves other aggregators asking without terms, as before", async () => {
    const { sent } = await load(settings({ sources: ["jobicy"] }), {}, ["product"]);
    expect(sent.map(({ url }) => url)).toEqual(["https://jobicy.invalid/jobs?q=any"]);
  });

  it("sends a stored key in the request header and skips a source without its required key", async () => {
    const withKey = await load(settings({ sources: ["ba"] }), { JOB_RADAR_BA_API_KEY: KEY }, []);
    expect(withKey.sent.map(({ headers }) => headers["X-Api-Key"])).toEqual([KEY]);
    expect(withKey.view.sources.find(({ source }) => source === "ba")?.state).toBe("ok");

    const without = await load(settings({ sources: ["ba"] }), {}, []);
    expect(without.sent).toEqual([]);
    expect(without.view.sources.find(({ source }) => source === "ba")?.state).toBe("skipped");
  });

  it("applies the settings of a source", async () => {
    const limited = fakeBoard("limited", "Limited Board", {
      requests: () => [{ url: "https://limited.invalid/jobs?page=1" }],
      next: (_body, request, page) => ({ ...request, url: `https://limited.invalid/jobs?page=${page + 1}` }),
      parse: () => ({ jobs: [jobSummary({ source: "limited", nativeId: "x", company: "Acme", title: "Engineer", url: "https://limited.invalid/x" })] }),
    });
    const sent: string[] = [];
    const transport = async (request: { url: string }) => {
      sent.push(request.url);
      return { status: 200, text: "{}", headers: {}, bytes: 2 };
    };
    const run = runSettingsOf([limited], settings({ sourceSettings: { limited: { maxPages: 2 } } }), {}, []);
    await loadRadar({ plugins: [limited], companies: [], transport, ...radarOptionsOf([limited], run) });
    expect(sent).toHaveLength(2);
  });
});
