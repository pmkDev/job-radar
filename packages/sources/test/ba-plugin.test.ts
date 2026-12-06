import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JobRadarError, loadDescriptionWith, runSources, type SourceConfig, type SourceRequest } from "@job-radar/core";
import { baPlugin } from "@job-radar/sources/ba";
import { fakeTransport } from "./support/ashby.js";

interface SearchPage {
  ergebnisliste: Record<string, unknown>[];
  maxErgebnisse: number;
  page: number;
  size: number;
}

const searchText = readFileSync(new URL("./fixtures/ba-search.json", import.meta.url), "utf8");
const detailText = readFileSync(new URL("./fixtures/ba-detail.json", import.meta.url), "utf8");
const search = (): SearchPage => JSON.parse(searchText) as SearchPage;

/** Obviously not a real key. */
const KEY = "placeholder-key";
/** As the runner hands it to the plugin, with the resolved age. */
const config: SourceConfig = { searchTerms: ["Example Developer"], credentials: { "api-key": KEY }, settings: { maxAgeDays: 30 } };
const context = {};
const API = "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service";
/** A clock a few days after the fixture's publication dates, so that the default age of 30 days keeps every job. */
const now = () => Date.parse("2026-12-06T12:00:00Z");

function firstRequest(settings: SourceConfig = config): SourceRequest {
  const [request] = baPlugin.requests(settings);
  if (!request) throw new Error("no request");
  return request;
}

describe("BA plugin: requests", () => {
  it("searches /pc/v6/jobs per search term for offer type 1, 100 per page, with the key in a header", () => {
    expect(baPlugin.requests({ ...config, searchTerms: ["Example Developer", "Platform"] })).toEqual([
      {
        url: `${API}/pc/v6/jobs?was=Example%20Developer&angebotsart=1&veroeffentlichtseit=30&size=100&page=1`,
        headers: { "X-API-Key": KEY },
        label: "Example Developer",
      },
      {
        url: `${API}/pc/v6/jobs?was=Platform&angebotsart=1&veroeffentlichtseit=30&size=100&page=1`,
        headers: { "X-API-Key": KEY },
        label: "Platform",
      },
    ]);
  });

  it("encodes the term and leaves out blank and repeated terms", () => {
    const requests = baPlugin.requests({ ...config, searchTerms: [" C++ & Co ", "", "  ", "C++ & Co"] });
    expect(requests.map(({ url }) => new URL(url).searchParams.get("was"))).toEqual(["C++ & Co"]);
  });

  it("asks for the configured number of days", () => {
    const url = new URL(firstRequest({ ...config, settings: { maxAgeDays: 7 } }).url);
    expect(url.searchParams.get("veroeffentlichtseit")).toBe("7");
  });

  it("asks without an age limit when it gets none", () => {
    const url = new URL(firstRequest({ ...config, settings: {} }).url);
    expect(url.searchParams.has("veroeffentlichtseit")).toBe(false);
  });

  it("has nothing to ask without search terms", () => {
    expect(baPlugin.requests({ credentials: { "api-key": KEY } })).toEqual([]);
  });
});

describe("BA plugin: skip", () => {
  it("skips the source with 'no key' while the key is missing or blank", () => {
    expect(baPlugin.skip?.({ searchTerms: ["x"] })).toBe("no key");
    expect(baPlugin.skip?.({ searchTerms: ["x"], credentials: { "api-key": "  " } })).toBe("no key");
  });

  it("runs with a key", () => {
    expect(baPlugin.skip?.(config)).toBeUndefined();
  });
});

describe("BA plugin: next", () => {
  it("follows the pages of the same search, with the same header, while the source has more", () => {
    const second = baPlugin.next?.(search(), firstRequest(), 1);
    expect(second).toEqual({
      url: `${API}/pc/v6/jobs?was=Example%20Developer&angebotsart=1&veroeffentlichtseit=30&size=100&page=2`,
      headers: { "X-API-Key": KEY },
      label: "Example Developer",
    });
  });

  it("stops at the last page and at an empty page", () => {
    const request = firstRequest();
    expect(baPlugin.next?.({ ...search(), maxErgebnisse: 100 }, request, 1)).toBeUndefined();
    expect(baPlugin.next?.({ ...search(), maxErgebnisse: 201 }, request, 2)).toMatchObject({
      url: expect.stringContaining("page=3"),
    });
    expect(baPlugin.next?.({ ...search(), maxErgebnisse: 300 }, request, 3)).toBeUndefined();
    expect(baPlugin.next?.({ ...search(), ergebnisliste: [] }, request, 1)).toBeUndefined();
    expect(baPlugin.next?.({ message: "odd" }, request, 1)).toBeUndefined();
  });

  it("keeps a search without an age limit without one", () => {
    const request = firstRequest({ ...config, settings: {} });
    const second = baPlugin.next?.(search(), request, 1);
    expect(second?.url).toBe(`${API}/pc/v6/jobs?was=Example%20Developer&angebotsart=1&size=100&page=2`);
  });

  it("does not follow a request whose age is no whole number", () => {
    const request = { ...firstRequest(), url: `${API}/pc/v6/jobs?was=x&veroeffentlichtseit=abc&page=1` };
    expect(baPlugin.next?.(search(), request, 1)).toBeUndefined();
  });
});

describe("BA plugin: parse", () => {
  it("turns the readable entries into job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = baPlugin.parse(search(), context);

    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(5);
    expect(jobs[0]).toEqual({
      id: "ba:10001-1000000001-S",
      source: "ba",
      company: "Beispiel Software GmbH",
      title: "Beispiel-Entwickler (m/w/d)",
      department: "Softwareentwickler/in",
      employmentType: "Vollzeit, unbefristet",
      locations: ["Beispielstadt, Deutschland", "Musterhafen, Deutschland"],
      workModel: "hybrid",
      remote: false,
      postedOn: "2026-12-01",
      url: "https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1000000001-S",
      compensation: "EUR 65,000–70,000",
      changeStamp: "2026-12-04T09:15:00",
    });
  });

  it("maps part-time and fixed-term, Austria, and no salary, without a work model", () => {
    const [, second] = baPlugin.parse(search(), context).jobs;
    expect(second).toMatchObject({
      employmentType: "Teilzeit, befristet",
      locations: ["Beispielwien, Österreich"],
      workModel: "unknown",
      remote: false,
    });
    expect(second).not.toHaveProperty("compensation");
  });

  it("does not turn 'home office excluded' into hybrid", () => {
    const [, , third] = baPlugin.parse(search(), context).jobs;
    expect(third).toMatchObject({ workModel: "unknown", locations: ["Beispielbrunn, Schweiz"] });
  });

  it("encodes the reference number in the posting URL", () => {
    const body = search();
    (body.ergebnisliste[0] as Record<string, unknown>)["referenznummer"] = "10001/odd ref";
    const [job] = baPlugin.parse(body, context).jobs;
    expect(job?.url).toBe("https://www.arbeitsagentur.de/jobsuche/jobdetail/10001%2Fodd%20ref");
  });

  it("counts entries that are no record as dropped", () => {
    const body = { ...search(), ergebnisliste: [null, "x", ...search().ergebnisliste.slice(0, 1)] };
    expect(baPlugin.parse(body, context)).toMatchObject({ dropped: 2, jobs: [{ id: "ba:10001-1000000001-S" }] });
  });

  it("reads a search without results, which has no list", () => {
    expect(baPlugin.parse({ maxErgebnisse: 0, page: 1, size: 100 }, context)).toEqual({ jobs: [], dropped: 0 });
  });

  it("rejects a response that is no search result", () => {
    expect(() => baPlugin.parse({ message: "nope" }, context)).toThrow(JobRadarError);
    expect(() => baPlugin.parse(null, context)).toThrow(/Unexpected Bundesagentur response/);
  });
});

describe("BA plugin: keep", () => {
  const { jobs } = baPlugin.parse(search(), context);

  it("keeps jobs in Germany, Austria and Switzerland and jobs without a place, and drops the rest", () => {
    expect(jobs.map((job) => baPlugin.keep?.(job, config))).toEqual([true, true, true, false, true]);
  });
});

describe("BA plugin: keep, places", () => {
  const keepPlaces = (stellenlokationen: unknown[]): boolean | undefined => {
    const record = { ...(search().ergebnisliste[0] as Record<string, unknown>), stellenlokationen };
    const [job] = baPlugin.parse({ ...search(), ergebnisliste: [record] }, context).jobs;
    return job && baPlugin.keep?.(job, config);
  };
  const place = (adresse: Record<string, unknown>) => ({ adresse });

  it("keeps a job that has one place in DACH among others abroad, and Liechtenstein", () => {
    expect(keepPlaces([place({ ort: "Exempleville", land: "FRANKREICH" }), place({ ort: "Beispielstadt", land: "DEUTSCHLAND" })])).toBe(true);
    expect(keepPlaces([place({ ort: "Beispieldorf", land: "LIECHTENSTEIN" })])).toBe(true);
  });

  it("drops a job whose places are all abroad, with the country's name in capitals and words", () => {
    expect(keepPlaces([place({ ort: "Exampletown", land: "VEREINIGTE_STAATEN" })])).toBe(false);
  });

  it("keeps a job whose places name no country or no town, because they cannot be told apart", () => {
    expect(keepPlaces([place({ ort: "Beispielstadt" })])).toBe(true);
    expect(keepPlaces([place({ land: "FRANKREICH" })])).toBe(true);
    expect(keepPlaces([{}, null])).toBe(true);
  });

  it("does not read a comma in a town name as the start of a country", () => {
    expect(keepPlaces([place({ ort: "Beispielfurt, Oder" })])).toBe(true);
    const [job] = baPlugin.parse(
      { ...search(), ergebnisliste: [{ ...(search().ergebnisliste[0] as object), stellenlokationen: [place({ ort: "Beispielfurt, Oder" })] }] },
      context,
    ).jobs;
    expect(job?.locations).toEqual(["Beispielfurt Oder"]);
  });
});

describe("BA plugin: description", () => {
  const [job] = baPlugin.parse(search(), context).jobs;
  if (!job) throw new Error("no job");

  it("asks /pc/v4/jobdetails/<base64 reference number> with the key in a header", () => {
    expect(baPlugin.descriptionRequest?.(job, config)).toEqual({
      url: `${API}/pc/v4/jobdetails/${Buffer.from("10001-1000000001-S").toString("base64")}`,
      headers: { "X-API-Key": KEY },
      label: job.id,
    });
  });

  it("fails with INVALID_CONFIG instead of sending a request without a key", () => {
    expect(() => baPlugin.descriptionRequest?.(job, {})).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });

  it("returns the text of the detail response", () => {
    expect(baPlugin.parseDescription?.(JSON.parse(detailText), job)).toBe(
      "Wir bauen Beispiele.\nIhre Aufgaben:\n- Beispiele schreiben\n- Beispiele prüfen\n\nSie bringen Neugier mit.",
    );
  });

  it("rejects a detail response without text", () => {
    expect(() => baPlugin.parseDescription?.({ referenznummer: "x" }, job)).toThrow(JobRadarError);
    expect(() => baPlugin.parseDescription?.(null, job)).toThrow(JobRadarError);
  });
});

describe("BA plugin: declaration, CORS", () => {
  it("declares that browsers cannot call it, so it runs in Node and through the artifact transport only", () => {
    expect(baPlugin.cors).toBe(false);
  });
});

describe("BA plugin: declaration", () => {
  it("is marked unofficial, is an aggregator, and declares its terms and its key", () => {
    expect(baPlugin).toMatchObject({
      id: "ba",
      kind: "aggregator",
      format: "json",
      official: false,
      site: "https://www.arbeitsagentur.de/jobsuche/",
      terms: { url: "https://github.com/bundesAPI/jobsuche-api", attribution: { url: "https://www.arbeitsagentur.de/jobsuche/" } },
      credentials: [
        {
          id: "api-key",
          envVar: "JOB_RADAR_BA_API_KEY",
          required: true,
          howToGetUrl: "https://github.com/bundesAPI/jobsuche-api",
        },
      ],
    });
  });
});

describe("BA plugin through the runner", () => {
  it("skips the source with 'no key' and sends no request", async () => {
    const transport = fakeTransport({ "*": searchText });
    const { sources } = await runSources([baPlugin], { ba: { searchTerms: ["x"] } }, transport);
    expect(sources[0]).toMatchObject({ state: "skipped", note: "no key" });
    expect(transport.requests).toEqual([]);
  });

  it("loads the pages of a search and returns the kept jobs, sending the key only in a header", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), maxErgebnisse: 5 }) });
    const { sources, jobs } = await runSources([baPlugin], { ba: config }, transport, { roles: false, now });
    expect(sources[0]).toMatchObject({ state: "ok", jobs: 4, dropped: 1 });
    expect(jobs.map(({ id }) => id)).toEqual(["ba:10001-1000000001-S", "ba:10001-1000000002-S", "ba:10001-1000000003-S", "ba:10001-1000000005-S"]);
    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.headers).toMatchObject({ "X-API-Key": KEY });
    expect(transport.requests[0]?.url).not.toContain(KEY);
  });

  it("searches the last 30 days and reads at most 3 pages per term by default", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), maxErgebnisse: 999 }) });
    const { sources } = await runSources([baPlugin], { ba: { ...config, settings: {} } }, transport, { roles: false, now });
    expect(transport.requests.map(({ url }) => new URL(url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
    expect(new URL(transport.requests[0]?.url ?? "").searchParams.get("veroeffentlichtseit")).toBe("30");
    expect(sources[0]?.note).toBe("Stopped after 3 pages for Example Developer");
  });

  it("takes a configured page limit and age up to the source's bounds", async () => {
    const transport = fakeTransport({ "*": JSON.stringify({ ...search(), maxErgebnisse: 999 }) });
    await runSources([baPlugin], { ba: { ...config, settings: { maxPages: 5, maxAgeDays: 100 } } }, transport, { roles: false, now });
    expect(transport.requests).toHaveLength(5);
    expect(new URL(transport.requests[0]?.url ?? "").searchParams.get("veroeffentlichtseit")).toBe("100");
  });

  it.each([{ maxAgeDays: 101 }, { maxPages: 11 }])("reports %o as a configuration error, which the source does not accept", async (settings) => {
    const transport = fakeTransport({ "*": searchText });
    const { sources } = await runSources([baPlugin], { ba: { ...config, settings } }, transport);
    expect(sources[0]).toMatchObject({ state: "error", errors: [{ code: "INVALID_CONFIG" }] });
    expect(transport.requests).toEqual([]);
  });

  it("loads the full text with the key from the configuration", async () => {
    const [job] = baPlugin.parse(search(), context).jobs;
    if (!job) throw new Error("no job");
    const transport = fakeTransport({ "*": detailText });
    const text = await loadDescriptionWith(job, { plugins: [baPlugin], transport, config: { ba: config } });
    expect(text).toContain("Ihre Aufgaben");
    expect(transport.requests[0]?.headers).toMatchObject({ "X-API-Key": KEY });
  });
});
