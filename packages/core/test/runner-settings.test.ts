import { describe, expect, it } from "vitest";
import {
  findRegion,
  jobSummary,
  runSources,
  type RegionDefinition,
  type SourceConfig,
  type SourcePlugin,
  type Transport,
} from "@job-radar/core";

/** An invented source whose list never ends: GET https://endless.test/jobs?page=<n> answers one job per page. */
function endlessPlugin(overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id: "endless",
    label: "Endless",
    kind: "board",
    site: "https://endless.test",
    format: "json",
    official: true,
    terms: { url: "https://endless.test/terms" },
    credentials: [],
    requests: () => [{ url: "https://endless.test/jobs?page=1", label: "newest" }],
    parse(body) {
      const { page } = body as { page: number };
      return {
        jobs: [jobSummary({ source: "endless", nativeId: `p${page}`, company: "Acme Robotics", title: "Engineer", url: `https://endless.test/p${page}` })],
      };
    },
    next: (_body, request, page) => ({ ...request, url: `https://endless.test/jobs?page=${page + 1}` }),
    ...overrides,
  };
}

/** Answers every page with its own number. */
const endless: Transport = async (request) => {
  const text = JSON.stringify({ page: Number(new URL(request.url).searchParams.get("page")) });
  return { status: 200, text, headers: {}, bytes: text.length };
};

describe("runSources page limit per source", () => {
  it("follows the plugin's default page limit", async () => {
    const plugin = endlessPlugin({ settings: { maxPages: { default: 2 } } });

    const result = await runSources([plugin], {}, endless);

    expect(result.sources[0]).toMatchObject({ state: "ok", requests: 2, jobs: 2, note: "Stopped after 2 pages for newest" });
  });

  it("takes the configured page limit over the plugin's default", async () => {
    const plugin = endlessPlugin({ settings: { maxPages: { default: 2, max: 10 } } });

    const result = await runSources([plugin], { endless: { settings: { maxPages: 4 } } }, endless);

    expect(result.sources[0]).toMatchObject({ state: "ok", requests: 4, jobs: 4 });
  });

  it("never reads more pages than the run's hard limit", async () => {
    const plugin = endlessPlugin({ settings: { maxPages: { default: 20 } } });

    const result = await runSources([plugin], { endless: { settings: { maxPages: 8 } } }, endless, { maxPages: 3 });

    expect(result.sources[0]).toMatchObject({ requests: 3, note: "Stopped after 3 pages for newest" });
  });

  it("reports a page limit above the plugin's bound as a configuration error of that source", async () => {
    const plugin = endlessPlugin({ settings: { maxPages: { default: 2, max: 5 } } });
    const other = endlessPlugin({ id: "other", label: "Other" });

    const result = await runSources([plugin, other], { endless: { settings: { maxPages: 6 } } }, endless, { maxPages: 1 });

    expect(result.sources[0]).toMatchObject({
      state: "error",
      requests: 0,
      errors: [{ target: "endless", code: "INVALID_CONFIG", message: expect.stringContaining("maxPages") }],
    });
    expect(result.sources[1]).toMatchObject({ state: "ok", requests: 1 });
  });

  it.each([0, -1, 2.5, Number.NaN])("reports the page limit %s as a configuration error", async (maxPages) => {
    const result = await runSources([endlessPlugin()], { endless: { settings: { maxPages } } }, endless);

    expect(result.sources[0]).toMatchObject({ state: "error", errors: [{ code: "INVALID_CONFIG" }] });
  });
});

/** An invented source that lists the given jobs once and puts the settings it got into its URL. */
function datedPlugin(postedOn: Record<string, string | undefined>, overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  const { next: _endless, ...base } = endlessPlugin();
  return {
    ...base,
    id: "dated",
    label: "Dated",
    requests: (config: SourceConfig) => [{ url: `https://dated.test/jobs?days=${String(config.settings?.maxAgeDays)}`, label: "dated" }],
    parse: () => ({
      jobs: Object.entries(postedOn).map(([nativeId, postedAt]) =>
        jobSummary({ source: "dated", nativeId, company: "Acme Robotics", title: "Engineer", url: `https://dated.test/${nativeId}`, postedAt }),
      ),
    }),
    ...overrides,
  };
}

function recording(): { transport: Transport; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    transport: async (request) => {
      urls.push(request.url);
      return { status: 200, text: "{}", headers: {}, bytes: 2 };
    },
  };
}

const NOW = Date.parse("2026-03-20T10:00:00Z");

describe("runSources maximum age", () => {
  const jobs = { fresh: "2026-03-18", edge: "2026-03-13", old: "2026-03-12", undated: undefined };

  it("leaves out jobs older than the configured number of days, keeps undated ones and counts the rest", async () => {
    const { transport } = recording();

    const result = await runSources([datedPlugin(jobs)], { dated: { settings: { maxAgeDays: 7 } } }, transport, { now: () => NOW });

    expect(result.jobs.map(({ id }) => id)).toEqual(["dated:fresh", "dated:edge", "dated:undated"]);
    expect(result.sources[0]).toMatchObject({ jobs: 3, filtered: { age: 1 } });
  });

  it("applies the plugin's default age and hands the resolved value to the plugin", async () => {
    const { transport, urls } = recording();
    const plugin = datedPlugin(jobs, { settings: { maxAgeDays: { default: 2, max: 100 } } });

    const result = await runSources([plugin], {}, transport, { now: () => NOW });

    expect(urls).toEqual(["https://dated.test/jobs?days=2"]);
    expect(result.jobs.map(({ id }) => id)).toEqual(["dated:fresh", "dated:undated"]);
  });

  it("keeps every job when neither the configuration nor the plugin sets an age", async () => {
    const { transport, urls } = recording();

    const result = await runSources([datedPlugin(jobs)], {}, transport, { now: () => NOW });

    expect(urls).toEqual(["https://dated.test/jobs?days=undefined"]);
    expect(result.jobs).toHaveLength(4);
    expect(result.sources[0]?.filtered).toBeUndefined();
  });

  it("reports an age above the plugin's bound as a configuration error", async () => {
    const { transport, urls } = recording();
    const plugin = datedPlugin(jobs, { settings: { maxAgeDays: { default: 30, max: 100 } } });

    const result = await runSources([plugin], { dated: { settings: { maxAgeDays: 101 } } }, transport);

    expect(urls).toHaveLength(0);
    expect(result.sources[0]).toMatchObject({ state: "error", errors: [{ code: "INVALID_CONFIG", message: expect.stringContaining("maxAgeDays") }] });
  });
});

describe("runSources region for plugins", () => {
  it("hands the run's region to the plugin, over one in the configuration", async () => {
    const { transport, urls } = recording();
    const dach = findRegion("dach") as RegionDefinition;
    const germany = findRegion("germany") as RegionDefinition;
    const plugin = datedPlugin({}, { requests: (config) => [{ url: `https://dated.test/jobs?region=${config.region?.id ?? "none"}` }] });

    await runSources([plugin], { dated: { region: germany } }, transport, { region: dach });
    await runSources([plugin], {}, transport);

    expect(urls).toEqual(["https://dated.test/jobs?region=dach", "https://dated.test/jobs?region=none"]);
  });
});
