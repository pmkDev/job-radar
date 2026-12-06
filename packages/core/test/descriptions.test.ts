import { describe, expect, it } from "vitest";
import {
  jobSummary,
  loadDescriptionWith,
  resolveWith,
  memoryCacheStore,
  runSources,
  type CacheOptions,
  type JobSummary,
  type SourcePlugin,
  type TransportRequest,
  type TransportResponse,
} from "@job-radar/core";

const DAY = 24 * 3_600_000;

/** A fake source server: answers with whatever `respond` returns and records every request. */
function fakeServer(respond: (request: TransportRequest) => TransportResponse) {
  const requests: TransportRequest[] = [];
  const transport = async (request: TransportRequest) => {
    requests.push(request);
    return respond(request);
  };
  return { transport, requests, urls: () => requests.map((request) => request.url) };
}

function ok(body: unknown): TransportResponse {
  const text = JSON.stringify(body);
  return { status: 200, text, headers: {}, bytes: text.length };
}

const notFound: TransportResponse = { status: 404, text: "Not Found", headers: {}, bytes: 9 };

/** A fake clock the test moves forward. */
function fakeClock(start = 0) {
  let time = start;
  return { now: () => time, set: (to: number) => (time = to) };
}

function job(nativeId: string, changeStamp?: string): JobSummary {
  return jobSummary({
    source: "detail",
    nativeId,
    company: "alpha",
    title: `Job ${nativeId}`,
    url: `https://example.test/alpha/${nativeId}`,
    board: "alpha",
    changeStamp,
  });
}

/**
 * An invented board source whose listing holds no full text: each job's text comes from
 * GET https://example.test/detail/<native id> as `{ text: string }`.
 */
const detailPlugin: SourcePlugin = {
  id: "detail",
  label: "Detail",
  kind: "board",
  site: "https://example.test",
  format: "json",
  official: true,
  terms: { url: "https://example.test/terms" },
  credentials: [],
  requests: () => [],
  parse: () => ({ jobs: [] }),
  descriptionRequest: (summary) => ({ url: `https://example.test/detail/${summary.id.split(":")[1] ?? ""}` }),
  parseDescription: (body) => (body as { text: string }).text,
};

/** Answers every detail request with the same text. */
function detailServer() {
  return fakeServer(() => ok({ text: "Text" }));
}

describe("loadDescriptionWith a description request", () => {
  it("reuses the cached text within 30 days and reloads it after them", async () => {
    let version = 1;
    const server = fakeServer(() => ok({ text: `Text version ${version}` }));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };
    const options = { plugins: [detailPlugin], transport: server.transport, cache };

    const first = await loadDescriptionWith(job("7"), options);
    version = 2;
    clock.set(29 * DAY);
    const withinWindow = await loadDescriptionWith(job("7"), options);
    clock.set(30 * DAY);
    const afterWindow = await loadDescriptionWith(job("7"), options);

    expect([first, withinWindow, afterWindow]).toEqual(["Text version 1", "Text version 1", "Text version 2"]);
    expect(server.urls()).toEqual(["https://example.test/detail/7", "https://example.test/detail/7"]);
  });

  it("reloads the text when the job's change stamp changes", async () => {
    let version = 1;
    const server = fakeServer(() => ok({ text: `Text version ${version}` }));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };
    const options = { plugins: [detailPlugin], transport: server.transport, cache };

    await loadDescriptionWith(job("7", "2026-11-01T10:00:00Z"), options);
    version = 2;
    const sameStamp = await loadDescriptionWith(job("7", "2026-11-01T10:00:00Z"), options);
    const newStamp = await loadDescriptionWith(job("7", "2026-11-20T08:00:00Z"), options);

    expect([sameStamp, newStamp]).toEqual(["Text version 1", "Text version 2"]);
    expect(server.requests).toHaveLength(2);
  });

  it("keeps texts per job", async () => {
    const server = fakeServer((request) => ok({ text: `Text of ${request.url.split("/").at(-1) ?? ""}` }));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };
    const options = { plugins: [detailPlugin], transport: server.transport, cache };

    await loadDescriptionWith(job("7"), options);
    const other = await loadDescriptionWith(job("8"), options);
    const again = await loadDescriptionWith(job("7"), options);

    expect([other, again]).toEqual(["Text of 8", "Text of 7"]);
    expect(server.requests).toHaveLength(2);
  });

  it("loads the text every time without a cache", async () => {
    const server = detailServer();

    await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport });
    await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport });

    expect(server.requests).toHaveLength(2);
  });

  it("reports a 404 for the description as POSTING_NOT_FOUND", async () => {
    const server = fakeServer(() => notFound);

    const error = await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport }).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND", message: expect.stringContaining("detail:7") });
  });

  it("answers from the cache alone in mode cached, however old, and reports a missing text as NOT_CACHED", async () => {
    const server = fakeServer(() => ok({ text: "Cached text" }));
    const clock = fakeClock();
    const store = memoryCacheStore();

    await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport, cache: { store, now: clock.now } });
    clock.set(90 * DAY);
    const cachedOptions = { plugins: [detailPlugin], transport: server.transport, cache: { store, now: clock.now, mode: "cached" as const } };
    const cached = await loadDescriptionWith(job("7"), cachedOptions);
    const missing = await loadDescriptionWith(job("8"), cachedOptions).catch((e: unknown) => e);

    expect(cached).toBe("Cached text");
    expect(missing).toMatchObject({ code: "NOT_CACHED" });
    expect(server.requests).toHaveLength(1);
  });

  it("reloads within 30 days in mode force", async () => {
    const server = fakeServer(() => ok({ text: "Text" }));
    const store = memoryCacheStore();

    await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport, cache: { store } });
    await loadDescriptionWith(job("7"), { plugins: [detailPlugin], transport: server.transport, cache: { store, mode: "force" } });

    expect(server.requests).toHaveLength(2);
  });

  it("takes the window from the cache options", async () => {
    const server = fakeServer(() => ok({ text: "Text" }));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now, descriptionTtlMs: DAY };
    const options = { plugins: [detailPlugin], transport: server.transport, cache };

    await loadDescriptionWith(job("7"), options);
    clock.set(DAY);
    await loadDescriptionWith(job("7"), options);

    expect(server.requests).toHaveLength(2);
  });

  it("rejects a job of a source it has no plugin for", async () => {
    const server = detailServer();
    const foreign = { ...job("7"), id: "other:7", source: "other" };

    const error = await loadDescriptionWith(foreign, { plugins: [detailPlugin], transport: server.transport }).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: "UNKNOWN_SOURCE" });
    expect(server.requests).toHaveLength(0);
  });
});

const LISTING_URL = "https://example.test/listing/alpha";

/**
 * An invented board source whose listing holds the full texts:
 * GET https://example.test/listing/<slug> answers `{ jobs: { id: string, text?: string }[] }`.
 */
const listingPlugin: SourcePlugin = {
  id: "listing",
  label: "Listing",
  kind: "board",
  site: "https://example.test",
  format: "json",
  official: true,
  terms: { url: "https://example.test/terms" },
  credentials: [],
  requests: ({ companies = [] }) =>
    companies.map((company) => ({ url: `https://example.test/listing/${company.slug}`, label: company.slug, context: { company } })),
  parse: (body, context) => ({
    jobs: (body as { jobs: { id: string }[] }).jobs.map(({ id }) =>
      jobSummary({
        source: "listing",
        nativeId: id,
        company: context.company?.slug ?? "",
        title: `Job ${id}`,
        url: `https://example.test/alpha/${id}`,
        board: context.company?.slug,
      }),
    ),
  }),
  parseDescription(body, summary) {
    const entry = (body as { jobs: { id: string; text?: string }[] }).jobs.find(({ id }) => `listing:${id}` === summary.id);
    if (!entry) return undefined;
    if (entry.text === undefined) throw new TypeError("no text");
    return entry.text;
  },
  postingFromUrl(url) {
    const [slug, nativeId] = url.pathname.split("/").filter(Boolean);
    return url.host === "example.test" && slug && nativeId ? { company: { slug }, nativeId } : undefined;
  },
};

describe("loadDescriptionWith a source whose listing holds the full text", () => {
  const listing = { jobs: [{ id: "7", text: "Listed text of 7" }, { id: "8", text: "Listed text of 8" }] };

  it("takes the text from the listing the runner loaded, without another request", async () => {
    const server = fakeServer(() => ok(listing));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };

    const radar = await runSources([listingPlugin], { listing: { companies: [{ slug: "alpha" }] } }, server.transport, { cache });
    const texts = await Promise.all(
      radar.jobs.map((summary) => loadDescriptionWith(summary, { plugins: [listingPlugin], transport: server.transport, cache })),
    );

    expect(texts).toEqual(["Listed text of 7", "Listed text of 8"]);
    expect(server.urls()).toEqual([LISTING_URL]);
  });

  it("loads the job's board listing when the text is not cached", async () => {
    const server = fakeServer(() => ok(listing));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };
    const options = { plugins: [listingPlugin], transport: server.transport, cache };
    const summary = { ...job("8"), id: "listing:8", source: "listing" };

    const text = await loadDescriptionWith(summary, options);
    const other = await loadDescriptionWith({ ...summary, id: "listing:7" }, options);

    expect([text, other]).toEqual(["Listed text of 8", "Listed text of 7"]);
    expect(server.urls()).toEqual([LISTING_URL]);
  });

  it("reports a job that is no longer in its board listing as POSTING_NOT_FOUND", async () => {
    const server = fakeServer(() => ok(listing));
    const summary = { ...job("9"), id: "listing:9", source: "listing" };

    const error = await loadDescriptionWith(summary, { plugins: [listingPlugin], transport: server.transport }).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND" });
  });

  it("still loads the listing when one job in it has no readable text, and reports that job's error on demand", async () => {
    const server = fakeServer(() => ok({ jobs: [{ id: "7" }, { id: "8", text: "Listed text of 8" }] }));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };

    const radar = await runSources([listingPlugin], { listing: { companies: [{ slug: "alpha" }] } }, server.transport, { cache });
    const options = { plugins: [listingPlugin], transport: server.transport, cache };
    const [first, second] = radar.jobs;
    const error = await loadDescriptionWith(first ?? job("7"), options).catch((e: unknown) => e);
    const text = await loadDescriptionWith(second ?? job("8"), options);

    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 2 });
    expect(error).toMatchObject({ code: "PLUGIN_ERROR" });
    expect(text).toBe("Listed text of 8");
  });

  it("does not answer with a cached text once the listing loaded from the source no longer has it", async () => {
    let jobs: { id: string; text?: string }[] = [{ id: "7", text: "Listed text of 7" }];
    const server = fakeServer(() => ok({ jobs }));
    const clock = fakeClock();
    const options = { plugins: [listingPlugin], transport: server.transport, cache: { store: memoryCacheStore(), now: clock.now } };

    await resolveWith("https://example.test/alpha/7", options);
    jobs = [{ id: "7" }];
    clock.set(7 * 3_600_000);
    const error = await resolveWith("https://example.test/alpha/7", options).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "PLUGIN_ERROR" });
  });

  it("reports a board job without its board as a plugin bug", async () => {
    const server = fakeServer(() => ok(listing));
    const { board: _board, ...summary } = { ...job("7"), id: "listing:7", source: "listing" };

    const error = await loadDescriptionWith(summary, { plugins: [listingPlugin], transport: server.transport }).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: "PLUGIN_ERROR" });
    expect(server.requests).toHaveLength(0);
  });
});
