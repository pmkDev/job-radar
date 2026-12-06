import { findRegion, memoryCacheStore, type RegionDefinition, type Transport, type TransportRequest } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { loadRadar, radarLoader } from "../src/radar.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";

const HOUR_MS = 3_600_000;

/** A transport that answers from `bodies` by URL (404 for anything else) and records every request. */
function fakeTransport(bodies: Record<string, string>, failing: readonly string[] = []) {
  const sent: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    sent.push(request);
    if (failing.includes(request.url)) return { status: 500, text: "", headers: {}, bytes: 0 };
    const text = bodies[request.url];
    if (text === undefined) return { status: 404, text: "", headers: {}, bytes: 0 };
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, sent };
}

const board = fakeBoard("fakeboard", "Fake Board");
const companies = [
  { system: "fakeboard", slug: "acme", name: "Acme Widgets" },
  { system: "fakeboard", slug: "globex" },
];
const bodies = {
  "https://fakeboard.invalid/acme": boardBody([
    { id: "a1", title: "Backend Engineer", locations: ["Berlin", "Remote"], workplace: "Hybrid", published: "2026-11-30T09:00:00Z" },
    { id: "a2", title: "Product Designer", workplace: "Remote" },
  ]),
  "https://fakeboard.invalid/globex": boardBody([{ id: "g1", title: "Data Analyst", locations: ["Vienna"], workplace: "OnSite" }]),
};

describe("loadRadar", () => {
  it("lists the jobs of every configured company of a browser source", async () => {
    const { transport, sent } = fakeTransport(bodies);
    const view = await loadRadar({ plugins: [board], companies, transport });

    expect(sent.map(({ url }) => url)).toEqual(["https://fakeboard.invalid/acme", "https://fakeboard.invalid/globex"]);
    expect(view.rows).toEqual([
      {
        id: "fakeboard:a1",
        company: "Acme Widgets",
        title: "Backend Engineer",
        locations: ["Berlin", "Remote"],
        workModel: "hybrid",
        postedOn: "2026-11-30",
        source: "Fake Board",
        url: "https://fakeboard.invalid/acme/a1",
      },
      {
        id: "fakeboard:a2",
        company: "Acme Widgets",
        title: "Product Designer",
        locations: [],
        workModel: "remote",
        source: "Fake Board",
        url: "https://fakeboard.invalid/acme/a2",
      },
      {
        id: "fakeboard:g1",
        company: "globex",
        title: "Data Analyst",
        locations: ["Vienna"],
        workModel: "on-site",
        source: "Fake Board",
        url: "https://fakeboard.invalid/globex/g1",
      },
    ]);
    expect(view.sources).toEqual([
      expect.objectContaining({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 3, errors: [] }),
    ]);
    expect(view.sources[0]?.pages).toEqual({ cache: 0, unchanged: 0, loaded: 2, old: 0 });
  });

  it("filters by the region it is given", async () => {
    const { transport } = fakeTransport(bodies);
    const view = await loadRadar({ plugins: [board], companies, transport, region: findRegion("dach") as RegionDefinition });

    expect(view.rows.map(({ id }) => id)).toEqual(["fakeboard:a1", "fakeboard:g1"]);
  });

  it("hands the per-source settings to the run", async () => {
    const { transport } = fakeTransport(bodies);
    // A day after the job's publication on 2026-11-30, an age of 0 days leaves it out; undated jobs stay.
    const now = () => Date.parse("2026-12-01T08:00:00Z");
    const view = await loadRadar({ plugins: [board], companies, transport, settings: { fakeboard: { maxAgeDays: 0 } }, now });

    expect(view.rows.map(({ id }) => id)).toEqual(["fakeboard:a2", "fakeboard:g1"]);
  });

  it("reports a source without CORS as not available in the browser and sends it no request", async () => {
    const closed = fakeBoard("closedboard", "Closed Board", { cors: false });
    const { transport, sent } = fakeTransport(bodies);
    const view = await loadRadar({
      plugins: [board, closed],
      companies: [...companies, { system: "closedboard", slug: "initech" }],
      transport,
    });

    expect(sent.map(({ url }) => url)).not.toContain("https://closedboard.invalid/initech");
    expect(view.sources.map(({ source, state }) => [source, state])).toEqual([
      ["fakeboard", "ok"],
      ["closedboard", "unavailable"],
    ]);
  });

  it("leaves unofficial sources off by default and sends them no request", async () => {
    const unofficial = fakeBoard("widgetboard", "Widget Board", { official: false });
    const { transport, sent } = fakeTransport(bodies);
    const view = await loadRadar({
      plugins: [board, unofficial],
      companies: [...companies, { system: "widgetboard", slug: "initech" }],
      transport,
    });

    expect(sent.map(({ url }) => url)).not.toContain("https://widgetboard.invalid/initech");
    expect(view.sources.find(({ source }) => source === "widgetboard")?.state).toBe("off");
  });

  it("runs the sources the caller enables", async () => {
    const unofficial = fakeBoard("widgetboard", "Widget Board", { official: false });
    const { transport } = fakeTransport({ ...bodies, "https://widgetboard.invalid/initech": boardBody([{ id: "w1", title: "QA Engineer" }]) });
    const view = await loadRadar({
      plugins: [board, unofficial],
      companies: [{ system: "widgetboard", slug: "initech" }],
      transport,
      enabled: (plugin) => plugin.id === "widgetboard",
    });

    expect(view.rows.map(({ id }) => id)).toEqual(["widgetboard:w1"]);
    expect(view.sources.map(({ source, state }) => [source, state])).toEqual([
      ["fakeboard", "off"],
      ["widgetboard", "ok"],
    ]);
  });

  it("keeps the jobs of the companies that loaded when another company fails", async () => {
    const { transport } = fakeTransport(bodies, ["https://fakeboard.invalid/globex"]);
    const view = await loadRadar({ plugins: [board], companies, transport });

    expect(view.rows.map(({ id }) => id)).toEqual(["fakeboard:a1", "fakeboard:a2"]);
    expect(view.sources[0]).toMatchObject({
      state: "partial",
      jobs: 2,
      errors: [{ target: "globex", code: "NETWORK", message: "Fake Board answered with HTTP 500" }],
    });
  });

  it("links only to http and https postings", async () => {
    const { transport } = fakeTransport({
      "https://fakeboard.invalid/acme": boardBody([{ id: "a1", title: "Backend Engineer" }]),
    });
    const scripted = fakeBoard("fakeboard", "Fake Board", {
      parse: (body, context) => {
        const { jobs } = board.parse(body, context);
        return { jobs: jobs.map((job) => ({ ...job, url: "javascript:alert(1)" })) };
      },
    });
    const view = await loadRadar({ plugins: [scripted], companies: [{ system: "fakeboard", slug: "acme" }], transport });

    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).not.toHaveProperty("url");
  });

  it("answers a second load within the freshness window from the cache", async () => {
    const store = memoryCacheStore();
    let now = Date.UTC(2026, 11, 1, 8);
    const cache = { store, now: () => now };
    const first = fakeTransport(bodies);
    await loadRadar({ plugins: [board], companies, transport: first.transport, cache });

    now += HOUR_MS;
    const second = fakeTransport(bodies);
    const view = await loadRadar({ plugins: [board], companies, transport: second.transport, cache });

    expect(second.sent).toEqual([]);
    expect(view.rows).toHaveLength(3);
    expect(view.sources[0]).toMatchObject({ state: "ok", pages: { cache: 2, unchanged: 0, loaded: 0, old: 0 }, cacheAgeMs: HOUR_MS });
  });
});

describe("radarLoader", () => {
  it("loads with the default region DACH or remote until the app has a region setting", async () => {
    const { transport, sent } = fakeTransport({
      ...bodies,
      "https://fakeboard.invalid/acme": boardBody([
        { id: "a1", title: "Backend Engineer", locations: ["Berlin"] },
        { id: "a2", title: "Product Designer", workplace: "Remote" },
        { id: "a3", title: "Data Analyst", locations: ["Austin, TX"] },
      ]),
    });
    const regions: (string | undefined)[] = [];
    const watched = fakeBoard("fakeboard", "Fake Board", {
      requests: (config) => {
        regions.push(config.region?.id);
        return board.requests(config);
      },
    });

    const view = await radarLoader({ plugins: [watched], companies, transport })();

    expect(regions).toEqual(["dach-or-remote"]);
    expect(sent).toHaveLength(2);
    expect(view.rows.map(({ id }) => id)).toEqual(["fakeboard:a1", "fakeboard:a2", "fakeboard:g1"]);
  });
});
