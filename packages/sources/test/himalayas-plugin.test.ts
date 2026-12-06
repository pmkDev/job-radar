import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findRegion, JobRadarError, runSources, type RegionDefinition, type SourceConfig, type SourceRequest } from "@job-radar/core";
import { himalayasPlugin } from "@job-radar/sources/himalayas";
import { fakeTransport } from "./support/ashby.js";

interface SearchPage {
  totalCount: number;
  jobs: Record<string, unknown>[];
}

const searchText = readFileSync(new URL("./fixtures/himalayas-search.json", import.meta.url), "utf8");
const search = (): SearchPage => JSON.parse(searchText) as SearchPage;

/** Obviously not a real key. */
const KEY = "placeholder-key";
const config: SourceConfig = { searchTerms: ["Example Developer"] };
const keyed: SourceConfig = { ...config, credentials: { "api-key": KEY } };
const context = {};
const API = "https://himalayas.app/jobs/api/search";
const region = (id: string) => findRegion(id) as RegionDefinition;
const germany: SourceConfig = { ...keyed, region: region("germany") };

function firstRequest(settings: SourceConfig = config): SourceRequest {
  const [request] = himalayasPlugin.requests(settings);
  if (!request) throw new Error("no request");
  return request;
}

describe("Himalayas plugin: requests", () => {
  it("searches per term, newest first, without a country filter and without a header when it has no region and no key", () => {
    expect(himalayasPlugin.requests({ searchTerms: ["Example Developer", "Platform"] })).toEqual([
      { url: `${API}?q=Example%20Developer&sort=recent&page=1`, label: "Example Developer" },
      { url: `${API}?q=Platform&sort=recent&page=1`, label: "Platform" },
    ]);
  });

  it("searches by the first country of the region only without a key, which limits the requests", () => {
    expect(himalayasPlugin.requests({ ...config, region: region("dach") })).toEqual([
      { url: `${API}?q=Example%20Developer&country=Germany&sort=recent&page=1`, label: "Example Developer Germany" },
    ]);
  });

  it("asks without a country filter for a region of the user's own under a generic id", () => {
    const own: RegionDefinition = { id: "dach", label: "Own", places: ["Gdansk"] };
    expect(himalayasPlugin.requests({ ...config, region: own }).map(({ url }) => new URL(url).searchParams.get("country"))).toEqual([null]);
  });

  it("searches per country of the region with a key", () => {
    expect(himalayasPlugin.requests({ ...keyed, region: region("dach") }).map(({ url, label }) => ({ url, label }))).toEqual(
      ["Germany", "Austria", "Switzerland"].map((country) => ({
        url: `${API}?q=Example%20Developer&country=${country}&sort=recent&page=1`,
        label: `Example Developer ${country}`,
      })),
    );
  });

  it.each([
    ["germany", ["Germany"]],
    ["us", ["United States"]],
    ["europe", [null]],
    ["dach-or-remote", [null]],
    ["remote-worldwide", [null]],
  ])("filters the region %s by its countries, or not at all where the region is wider", (id, countries) => {
    const urls = himalayasPlugin.requests({ ...config, region: region(id) }).map(({ url }) => new URL(url).searchParams.get("country"));
    expect(urls).toEqual(countries);
  });

  it("sends the key as a bearer token in a header only", () => {
    const request = firstRequest(keyed);
    expect(request.headers).toEqual({ Authorization: `Bearer ${KEY}` });
    expect(request.url).not.toContain(KEY);
  });

  it("ignores a blank key, encodes terms and leaves out blank and repeated ones", () => {
    const request = himalayasPlugin.requests({ searchTerms: [" C++ & Co ", "", "C++ & Co"], credentials: { "api-key": "  " } });
    expect(request).toHaveLength(1);
    expect(request[0]?.headers).toBeUndefined();
    expect(new URL(request[0]?.url ?? "").searchParams.get("q")).toBe("C++ & Co");
  });

  it("has nothing to ask without search terms", () => {
    expect(himalayasPlugin.requests({})).toEqual([]);
  });
});

describe("Himalayas plugin: next", () => {
  it("reads only the first page without a key, so that the source does not block the client", () => {
    expect(himalayasPlugin.next?.(search(), firstRequest(), 1)).toBeUndefined();
  });

  it("follows the pages of the same search with the same header while the source has more", () => {
    expect(himalayasPlugin.next?.(search(), firstRequest(germany), 1)).toEqual({
      url: `${API}?q=Example%20Developer&country=Germany&sort=recent&page=2`,
      headers: { Authorization: `Bearer ${KEY}` },
      label: "Example Developer Germany",
    });
    expect(himalayasPlugin.next?.(search(), firstRequest(keyed), 1)?.url).toBe(`${API}?q=Example%20Developer&sort=recent&page=2`);
  });

  it("stops at the last page and at an empty page", () => {
    const request = firstRequest(keyed);
    expect(himalayasPlugin.next?.({ ...search(), totalCount: 20 }, request, 1)).toBeUndefined();
    expect(himalayasPlugin.next?.({ ...search(), totalCount: 999 }, request, 2)).toMatchObject({ url: expect.stringContaining("page=3") });
    expect(himalayasPlugin.next?.({ ...search(), totalCount: 60 }, request, 3)).toBeUndefined();
    expect(himalayasPlugin.next?.({ ...search(), jobs: [] }, request, 1)).toBeUndefined();
    expect(himalayasPlugin.next?.({ message: "odd" }, request, 1)).toBeUndefined();
  });

  it("does not guess the search of a request whose URL has none", () => {
    expect(himalayasPlugin.next?.(search(), { url: `${API}?page=1` }, 1)).toBeUndefined();
  });
});

describe("Himalayas plugin: parse", () => {
  it("turns the readable entries into job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = himalayasPlugin.parse(search(), context);
    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toEqual({
      id: "himalayas:example-works_example-platform-engineer-1000001",
      source: "himalayas",
      company: "Example Works",
      title: "Example Platform Engineer",
      department: "Software-Engineering",
      employmentType: "Full Time",
      locations: ["Germany", "Austria"],
      workModel: "remote",
      remote: true,
      postedOn: "2026-12-04",
      changeStamp: "2026-12-04T16:00:00.000Z",
      url: "https://himalayas.app/companies/example-works/jobs/example-platform-engineer-1000001?utm_source=api",
      compensation: "EUR 60,000–80,000 / year",
    });
  });

  it("leaves out an expired job without counting it as dropped", () => {
    const { jobs, dropped } = himalayasPlugin.parse(search(), context);
    expect(dropped).toBe(1);
    expect(jobs.map(({ company }) => company)).not.toContain("Alt Corp");
  });

  it("keeps the application link unchanged", () => {
    for (const [index, job] of himalayasPlugin.parse(search(), context).jobs.entries()) {
      expect(job.url).toBe(search().jobs[index]?.["applicationLink"]);
    }
  });

  it("calls a job without restrictions worldwide, and leaves out an absent salary", () => {
    const [, second] = himalayasPlugin.parse(search(), context).jobs;
    expect(second).toMatchObject({ locations: ["Worldwide"], department: "Customer-Support", employmentType: "Contractor" });
    expect(second).not.toHaveProperty("compensation");
  });

  it("writes a single salary figure once", () => {
    expect(himalayasPlugin.parse(search(), context).jobs[2]?.compensation).toBe("USD 50,000 / year");
  });

  it("falls back to the guid when there is no application link", () => {
    const body = search();
    delete body.jobs[0]?.["applicationLink"];
    expect(himalayasPlugin.parse(body, context).jobs[0]?.url).toBe(
      "https://himalayas.app/companies/example-works/jobs/example-platform-engineer-1000001",
    );
  });

  it("counts entries that are no record as dropped", () => {
    const body = { ...search(), jobs: [null, "x", ...search().jobs.slice(0, 1)] };
    expect(himalayasPlugin.parse(body, context)).toMatchObject({ dropped: 2, jobs: [{ title: "Example Platform Engineer" }] });
  });

  it("reads a search without results", () => {
    expect(himalayasPlugin.parse({ totalCount: 0, jobs: [] }, context)).toEqual({ jobs: [], dropped: 0 });
  });

  it("rejects a response that is no search result", () => {
    expect(() => himalayasPlugin.parse({ message: "nope" }, context)).toThrow(JobRadarError);
    expect(() => himalayasPlugin.parse(null, context)).toThrow(/Unexpected Himalayas response/);
  });
});

describe("Himalayas plugin: description", () => {
  const [job, second] = himalayasPlugin.parse(search(), context).jobs;
  if (!job || !second) throw new Error("no jobs");

  it("has no extra request: the full text is in the listing", () => {
    expect(himalayasPlugin.descriptionRequest).toBeUndefined();
  });

  it("returns the text of the job in the listing", () => {
    expect(himalayasPlugin.parseDescription?.(search(), job)).toBe("About the role\nWe build examples.\n• Write examples\n• Review examples");
    expect(himalayasPlugin.parseDescription?.(search(), second)).toBe("Answer questions.\nBe kind.");
  });

  it("returns nothing for a job that is not in the response", () => {
    expect(himalayasPlugin.parseDescription?.({ jobs: [] }, job)).toBeUndefined();
  });

  it("rejects a listing job without text", () => {
    const body = search();
    delete body.jobs[0]?.["description"];
    expect(() => himalayasPlugin.parseDescription?.(body, job)).toThrow(JobRadarError);
  });
});

describe("Himalayas plugin: declaration", () => {
  it("is an aggregator that is off by default, has no CORS, and declares terms, attribution and an optional key", () => {
    expect(himalayasPlugin).toMatchObject({
      id: "himalayas",
      kind: "aggregator",
      format: "json",
      official: false,
      cors: false,
      site: "https://himalayas.app",
      terms: { url: "https://himalayas.app/api", attribution: { url: "https://himalayas.app" } },
      credentials: [{ id: "api-key", envVar: "JOB_RADAR_HIMALAYAS_API_KEY", required: false, howToGetUrl: "https://himalayas.app/api" }],
    });
    expect(himalayasPlugin.terms.attribution?.text).toMatch(/Himalayas/);
  });
});

describe("Himalayas plugin through the runner", () => {
  it("runs without a key and sends no Authorization header", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), totalCount: 3 }) });
    const { sources, jobs } = await runSources([himalayasPlugin], { himalayas: config }, transport, { roles: false });
    expect(sources[0]).toMatchObject({ state: "ok", jobs: 3, dropped: 1 });
    expect(jobs).toHaveLength(3);
    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.headers?.["Authorization"]).toBeUndefined();
  });

  it("reads 3 pages per term with a key by default, and the configured number", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), totalCount: 999 }) });
    await runSources([himalayasPlugin], { himalayas: keyed }, transport, { roles: false });
    expect(transport.requests).toHaveLength(3);
    const more = fakeTransport({ "*": JSON.stringify({ ...search(), totalCount: 999 }) });
    await runSources([himalayasPlugin], { himalayas: { ...keyed, settings: { maxPages: 5 } } }, more, { roles: false });
    expect(more.requests).toHaveLength(5);
  });

  it("sends the key only in a header", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), totalCount: 3 }) });
    await runSources([himalayasPlugin], { himalayas: keyed }, transport, { roles: false });
    expect(transport.requests[0]?.headers).toMatchObject({ Authorization: `Bearer ${KEY}` });
    expect(transport.requests[0]?.url).not.toContain(KEY);
  });
});
