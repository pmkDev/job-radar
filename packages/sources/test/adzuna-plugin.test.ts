import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JobRadarError, memoryCacheStore, runSources, type CacheOptions, type SourceConfig, type TransportRequest } from "@job-radar/core";
import { adzunaPlugin } from "@job-radar/sources/adzuna";
import { fakeTransport } from "./support/ashby.js";

interface Results {
  count: number;
  results: Record<string, unknown>[];
}

const resultsText = readFileSync(new URL("./fixtures/adzuna-search.json", import.meta.url), "utf8");
const results = (): Results => JSON.parse(resultsText) as Results;

/** Obviously not real credentials. Both hold characters that a URL percent-encodes. */
const APP_ID = "invented id/1";
const APP_KEY = "invented key&2";
const config: SourceConfig = { searchTerms: ["Sample Developer"], credentials: { "app-id": APP_ID, "app-key": APP_KEY } };
const context = {};
const URL_START = "https://api.adzuna.com/v1/api/jobs/de/search/1?app_id=invented%20id%2F1&app_key=invented%20key%262&results_per_page=50&what=";

describe("Adzuna plugin: requests", () => {
  it("asks for the newest 50 jobs per search term with the user's own credentials, labelled by the term", () => {
    expect(adzunaPlugin.requests({ ...config, searchTerms: [" C++ & Co ", "", "C++ & Co", "Data"] })).toEqual([
      { url: `${URL_START}C%2B%2B%20%26%20Co&sort_by=date`, label: "C++ & Co" },
      { url: `${URL_START}Data&sort_by=date`, label: "Data" },
    ]);
  });

  it("passes the maximum age to the API", () => {
    const [request] = adzunaPlugin.requests({ ...config, settings: { maxAgeDays: 7 } });
    expect(new URL(request?.url ?? "").searchParams.get("max_days_old")).toBe("7");
  });

  it("sends nothing without both credentials, and says why without naming a value", () => {
    for (const credentials of [undefined, {}, { "app-id": APP_ID }, { "app-key": APP_KEY }, { "app-id": "  ", "app-key": APP_KEY }]) {
      const incomplete: SourceConfig = { searchTerms: ["x"], ...(credentials ? { credentials } : {}) };
      expect(adzunaPlugin.requests(incomplete)).toEqual([]);
      expect(adzunaPlugin.skip?.(incomplete)).toMatch(/app id and app key/);
    }
    expect(adzunaPlugin.skip?.(config)).toBeUndefined();
  });

  it("asks for nothing without a search term", () => {
    expect(adzunaPlugin.requests({ credentials: config.credentials as Record<string, string> })).toEqual([]);
  });
});

describe("Adzuna plugin: next", () => {
  const first = adzunaPlugin.requests(config)[0] as { url: string; label: string };

  it("asks for the following page of the same search while the count says there are more", () => {
    const next = adzunaPlugin.next?.(results(), first, 1);
    expect(next?.label).toBe("Sample Developer");
    expect(next?.url).toBe(first.url.replace("/search/1?", "/search/2?"));
    expect(adzunaPlugin.next?.(results(), { ...first, url: first.url.replace("/search/1?", "/search/2?") }, 2)?.url).toContain("/search/3?");
  });

  it.each([
    ["the last page", { ...results(), count: 50 }, 1],
    ["an empty page", { count: 500, results: [] }, 1],
    ["a response without a count", { results: results().results }, 1],
    ["a response that is no result list", { message: "no" }, 1],
  ])("stops at %s", (_name, body, page) => {
    expect(adzunaPlugin.next?.(body, first, page)).toBeUndefined();
  });

  it("does not follow a request that points to another host", () => {
    expect(adzunaPlugin.next?.(results(), { ...first, url: "https://elsewhere.invalid/search/1?app_id=x" }, 1)).toBeUndefined();
  });
});

describe("Adzuna plugin: parse", () => {
  it("turns the readable entries into job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = adzunaPlugin.parse(results(), context);

    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(4);
    expect(jobs[0]).toEqual({
      id: "adzuna:4500001",
      source: "adzuna",
      company: "Beispiel Werke GmbH",
      title: "Sample Developer (m/w/d)",
      department: "IT Jobs",
      employmentType: "full-time, permanent",
      locations: ["Berlin", "Deutschland"],
      workModel: "unknown",
      remote: false,
      postedOn: "2026-12-05",
      url: "https://www.adzuna.de/land/ad/4500001?se=invented-token&utm_medium=api&utm_source=invented-source&v=A1B2C3",
      compensation: "50000–70000 EUR/year",
    });
  });

  it("keeps the redirect URL unchanged as the application link", () => {
    const { jobs } = adzunaPlugin.parse(results(), context);
    expect(jobs.map(({ url }) => url)).toEqual(results().results.slice(0, 4).map((entry) => entry["redirect_url"]));
  });

  it("does not show an estimate as the salary, and shows a minimum or a single figure as given", () => {
    const { jobs } = adzunaPlugin.parse(results(), context);
    expect(jobs[1]).not.toHaveProperty("compensation");
    expect(jobs[2]).toMatchObject({ compensation: "from 45000 EUR/year" });
    expect(jobs[3]).not.toHaveProperty("compensation");
    const single = { results: [{ ...results().results[0], salary_min: 60000, salary_max: 60000 }] };
    expect(adzunaPlugin.parse(single, context).jobs[0]).toMatchObject({ compensation: "60000 EUR/year" });
  });

  it("takes the places of the area, a numeric id and an unreadable date as they come", () => {
    const { jobs } = adzunaPlugin.parse(results(), context);
    expect(jobs[1]).toMatchObject({ id: "adzuna:4500002", locations: ["Deutschland"], employmentType: "part-time" });
    expect(jobs[2]).toMatchObject({ locations: ["München, Bayern", "Deutschland", "Bayern", "München"] });
    expect(jobs[2]).not.toHaveProperty("postedOn");
    expect(jobs[3]).toMatchObject({ locations: ["Hamburg"], remote: false });
  });

  it("rejects a response without a result list", () => {
    expect(() => adzunaPlugin.parse({ exception: "nope" }, context)).toThrow(JobRadarError);
    expect(() => adzunaPlugin.parse(null, context)).toThrow(/Unexpected Adzuna response/);
  });
});

describe("Adzuna plugin: parseDescription", () => {
  const { jobs } = adzunaPlugin.parse(results(), context);

  it("returns the snippet of the listing as plain text", () => {
    expect(adzunaPlugin.parseDescription?.(results(), jobs[0] as never)).toBe("We build examples & more for sample customers in the invented city …");
  });

  it("returns undefined for a job that is not in the listing", () => {
    expect(adzunaPlugin.parseDescription?.({ count: 0, results: [] }, jobs[0] as never)).toBeUndefined();
  });

  it("fails when the job is in the listing without a snippet", () => {
    expect(() => adzunaPlugin.parseDescription?.(results(), jobs[3] as never)).toThrow(JobRadarError);
  });
});

describe("Adzuna plugin: declaration", () => {
  it("links the word Adzuna to the German domain, needs two credentials and is off until selected", () => {
    expect(adzunaPlugin).toMatchObject({
      id: "adzuna",
      kind: "aggregator",
      format: "json",
      official: false,
      site: "https://www.adzuna.de",
      terms: { attribution: { text: "Jobs by Adzuna", url: "https://www.adzuna.de" } },
    });
    expect(adzunaPlugin.credentials.map(({ id, envVar, required, howToGetUrl }) => ({ id, envVar, required, howToGetUrl }))).toEqual([
      { id: "app-id", envVar: "JOB_RADAR_ADZUNA_APP_ID", required: true, howToGetUrl: "https://developer.adzuna.com/signup" },
      { id: "app-key", envVar: "JOB_RADAR_ADZUNA_APP_KEY", required: true, howToGetUrl: "https://developer.adzuna.com/signup" },
    ]);
  });

  it("does not declare that browsers may not call it", () => {
    expect(adzunaPlugin.cors).not.toBe(false);
  });
});

describe("Adzuna plugin: the credentials stay out of everything the run keeps", () => {
  const secrets = [APP_ID, APP_KEY, encodeURIComponent(APP_ID), encodeURIComponent(APP_KEY)];
  const hasSecret = (text: string) => secrets.some((secret) => text.includes(secret));

  /** A store that records every key and value it was given. */
  function recordingStore() {
    const inner = memoryCacheStore();
    const written: string[] = [];
    return {
      written,
      store: {
        get: (key: string) => inner.get(key),
        set: async (key: string, value: string) => {
          written.push(key, value);
          await inner.set(key, value);
        },
        prune: (isExpired: (value: string) => boolean) => inner.prune?.(isExpired) ?? Promise.resolve(),
      },
    };
  }

  const pageOne = JSON.stringify(results());
  const pageTwo = JSON.stringify({ count: 120, results: [results().results[1]] });
  const routes = (): Record<string, string> => {
    const first = adzunaPlugin.requests(config)[0]?.url ?? "";
    return { [first]: pageOne, [first.replace("/search/1?", "/search/2?")]: pageTwo, [first.replace("/search/1?", "/search/3?")]: JSON.stringify({ count: 120, results: [] }) };
  };

  it("sends the credentials to Adzuna but keeps them out of the cache, with its keys and follow-up requests", async () => {
    const transport = fakeTransport(routes());
    const { store, written } = recordingStore();
    const cache: CacheOptions = { store };

    const first = await runSources([adzunaPlugin], { adzuna: { ...config, settings: { maxPages: 2 } } }, transport, { cache, roles: false });

    expect(first.sources[0]).toMatchObject({ state: "ok", requests: 2 });
    expect(first.jobs.length).toBeGreaterThan(0);
    expect(transport.requests.every((request: TransportRequest) => request.url.includes("app_id=invented%20id%2F1") && request.url.includes("app_key=invented%20key%262"))).toBe(true);
    expect(written.length).toBeGreaterThan(0);
    expect(written.filter(hasSecret)).toEqual([]);
    expect(JSON.stringify(first)).not.toMatch(/invented (id|key)/);

    // The second run is served from the cache, which is found again by the same request and gives the same jobs.
    const again = await runSources([adzunaPlugin], { adzuna: { ...config, settings: { maxPages: 2 } } }, transport, { cache, roles: false });
    expect(again.sources[0]).toMatchObject({ state: "ok", requests: 0, pages: { cache: 2 } });
    expect(again.jobs).toEqual(first.jobs);
  });

  it("continues from a cached first page with the credentials of the current run", async () => {
    const transport = fakeTransport(routes());
    const { store } = recordingStore();
    const settings = { maxPages: 1 };
    await runSources([adzunaPlugin], { adzuna: { ...config, settings } }, transport, { cache: { store }, roles: false });
    transport.requests.length = 0;

    const wider = await runSources([adzunaPlugin], { adzuna: { ...config, settings: { maxPages: 2 } } }, transport, { cache: { store }, roles: false });

    expect(wider.sources[0]).toMatchObject({ state: "ok", pages: { cache: 1, loaded: 1 } });
    expect(transport.requests.map(({ url }) => url)).toEqual([adzunaPlugin.requests(config)[0]?.url.replace("/search/1?", "/search/2?")]);
  });

  it("names the search term, never the URL, in a failed source's error, and removes a credential that a message carries", async () => {
    const transport = fakeTransport({});
    const failed = await runSources([adzunaPlugin], { adzuna: config }, transport, { roles: false });
    expect(failed.sources[0]?.errors).toEqual([{ target: "Sample Developer", code: "NETWORK", message: "Adzuna answered with HTTP 404" }]);

    const leaking = async (request: TransportRequest) => {
      throw new Error(`socket closed for ${request.url}`);
    };
    const broken = await runSources([adzunaPlugin], { adzuna: config }, leaking, { roles: false });
    const report = JSON.stringify(broken.sources[0]);
    expect(report).toContain("***");
    expect(hasSecret(report)).toBe(false);
    expect(report).not.toContain("app_key=invented");
  });

  it("reports a refused credential as an unauthorized source without a URL", async () => {
    const refuse = async () => ({ status: 401, text: "", headers: {}, bytes: 0 });
    const result = await runSources([adzunaPlugin], { adzuna: config }, refuse, { roles: false });
    expect(result.sources[0]).toMatchObject({ state: "error" });
    expect(result.sources[0]?.errors).toMatchObject([{ code: "UNAUTHORIZED", target: "Sample Developer" }]);
    expect(hasSecret(JSON.stringify(result.sources[0]))).toBe(false);
  });
});
