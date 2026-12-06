import { describe, expect, it } from "vitest";
import {
  jobSummary,
  memoryCacheStore,
  runSources,
  type CacheOptions,
  type CacheStore,
  type SourcePlugin,
  type TransportRequest,
  type TransportResponse,
} from "@job-radar/core";

const HOUR = 3_600_000;
const BOARD_URL = "https://example.test/alpha?page=1";

/** A fake source server: answers with whatever `respond` returns and records every request. */
function fakeServer(respond: (request: TransportRequest, call: number) => TransportResponse | Promise<TransportResponse>) {
  const requests: TransportRequest[] = [];
  const transport = async (request: TransportRequest) => {
    requests.push(request);
    return respond(request, requests.length);
  };
  return { transport, requests };
}

function ok(body: unknown, headers: Record<string, string> = {}): TransportResponse {
  const text = JSON.stringify(body);
  return { status: 200, text, headers, bytes: text.length };
}

const notModified: TransportResponse = { status: 304, text: "", headers: {}, bytes: 0 };

/**
 * An invented board source: GET https://example.test/<slug>?page=<n> answers
 * `{ titles: string[], more?: boolean }`. A title that is not a string is an item it cannot read.
 */
function examplePlugin(overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  const pageUrl = (slug: string, page: number) => `https://example.test/${slug}?page=${page}`;
  return {
    id: "example",
    label: "Example",
    kind: "board",
    site: "https://example.test",
    format: "json",
    official: true,
    terms: { url: "https://example.test/terms" },
    credentials: [],
    requests: ({ companies = [] }) =>
      companies.map((company) => ({ url: pageUrl(company.slug, 1), label: company.slug, context: { company } })),
    parse(body, context) {
      const titles = (body as { titles: unknown[] }).titles;
      const slug = context.company?.slug ?? "";
      const readable = titles.filter((title): title is string => typeof title === "string");
      return {
        jobs: readable.map((title) =>
          jobSummary({ source: "example", nativeId: title, company: slug, title, url: `https://example.test/${slug}/${title}` }),
        ),
        dropped: titles.length - readable.length,
      };
    },
    next(body, request, page) {
      if (!(body as { more?: boolean }).more) return undefined;
      const slug = request.context?.company?.slug ?? "";
      return { ...request, url: pageUrl(slug, page + 1) };
    },
    ...overrides,
  };
}

const config = { example: { companies: [{ slug: "alpha" }] } };
const titlesOf = (jobs: { title: string }[]) => jobs.map((job) => job.title);

/** A fake clock the test moves forward. */
function fakeClock(start = 0) {
  let time = start;
  return { now: () => time, set: (to: number) => (time = to) };
}

describe("runSources with a cache", () => {
  it("sends no request while the entry is within the freshness window", async () => {
    const server = fakeServer(() => ok({ titles: ["a1", "a2"] }));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(5 * HOUR);
    const second = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(server.requests).toHaveLength(1);
    expect(titlesOf(second.jobs)).toEqual(["a1", "a2"]);
    expect(second.sources[0]).toMatchObject({
      state: "ok",
      requests: 0,
      pages: { cache: 1, unchanged: 0, loaded: 0, old: 0 },
      cacheAgeMs: 5 * HOUR,
      bytes: 0,
    });
  });

  it("revalidates after the window with the stored validators, and a 304 keeps the jobs and restarts the window", async () => {
    const validators = { etag: 'W/"v1"', "last-modified": "Sat, 05 Dec 2026 18:00:00 GMT" };
    const server = fakeServer((_request, call) => (call === 1 ? ok({ titles: ["a1"] }, validators) : notModified));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(7 * HOUR);
    const revalidated = await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(12 * HOUR);
    const withinNewWindow = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(server.requests.map((request) => request.validators)).toEqual([
      undefined,
      { etag: 'W/"v1"', lastModified: "Sat, 05 Dec 2026 18:00:00 GMT" },
    ]);
    expect(titlesOf(revalidated.jobs)).toEqual(["a1"]);
    expect(revalidated.sources[0]).toMatchObject({
      state: "ok",
      requests: 1,
      pages: { cache: 0, unchanged: 1, loaded: 0, old: 0 },
      cacheAgeMs: 0,
    });
    expect(withinNewWindow.sources[0]).toMatchObject({ requests: 0, pages: { cache: 1 }, cacheAgeMs: 5 * HOUR });
  });

  it("replaces the cached jobs when the source answers 200 after the window", async () => {
    const server = fakeServer((_request, call) => (call === 1 ? ok({ titles: ["old"] }, { etag: '"v1"' }) : ok({ titles: ["new"] })));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(7 * HOUR);
    const reloaded = await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(8 * HOUR);
    const fromCache = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(titlesOf(reloaded.jobs)).toEqual(["new"]);
    expect(reloaded.sources[0]).toMatchObject({ pages: { loaded: 1 }, bytes: 18 });
    expect(reloaded.sources[0]).not.toHaveProperty("cacheAgeMs");
    expect(titlesOf(fromCache.jobs)).toEqual(["new"]);
    expect(server.requests).toHaveLength(2);
  });

  it("keeps the cached jobs as an old state and reports the source as partial when the source fails", async () => {
    const server = fakeServer((_request, call) => (call === 1 ? ok({ titles: ["a1"] }) : { status: 503, text: "", headers: {}, bytes: 0 }));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache });
    clock.set(30 * HOUR);
    const result = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(titlesOf(result.jobs)).toEqual(["a1"]);
    expect(result.sources[0]).toMatchObject({
      state: "partial",
      jobs: 1,
      requests: 1,
      pages: { cache: 0, unchanged: 0, loaded: 0, old: 1 },
      cacheAgeMs: 30 * HOUR,
      errors: [{ target: "alpha", code: "NETWORK", message: "Example answered with HTTP 503 (kept the cached state)" }],
    });
  });

  it("takes the rest of a failing chain from the cache without asking the source again", async () => {
    let up = true;
    const server = fakeServer((request) => {
      if (!up) throw new TypeError("connection refused");
      return ok(request.url.endsWith("page=1") ? { titles: ["p1"], more: true } : { titles: ["p2"] });
    });
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache });
    up = false;
    clock.set(7 * HOUR);
    const result = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(titlesOf(result.jobs)).toEqual(["p1", "p2"]);
    expect(result.sources[0]).toMatchObject({ state: "partial", requests: 1, pages: { old: 2 } });
    expect(result.sources[0]?.errors).toHaveLength(1);
  });

  it("reports a chain that ends early because a later page is not cached", async () => {
    const down: TransportResponse = { status: 503, text: "", headers: {}, bytes: 0 };
    let up = true;
    const server = fakeServer(() => (up ? ok({ titles: ["p1"], more: true }) : down));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([examplePlugin()], config, server.transport, { cache, maxPages: 1 });
    up = false;
    clock.set(7 * HOUR);
    const result = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(titlesOf(result.jobs)).toEqual(["p1"]);
    expect(result.sources[0]).toMatchObject({
      state: "partial",
      jobs: 1,
      requests: 1,
      pages: { old: 1 },
      errors: [
        {
          target: "alpha",
          code: "NOT_CACHED",
          message: "Example: page 2 of alpha is not cached, so the list ends after page 1 (Example answered with HTTP 503)",
        },
      ],
    });
  });

  it("revalidates within the window in mode force", async () => {
    const server = fakeServer((_request, call) => (call === 1 ? ok({ titles: ["a1"] }, { etag: '"v1"' }) : notModified));
    const clock = fakeClock();
    const store = memoryCacheStore();

    await runSources([examplePlugin()], config, server.transport, { cache: { store, now: clock.now } });
    clock.set(1);
    const forced = await runSources([examplePlugin()], config, server.transport, {
      cache: { store, now: clock.now, mode: "force" },
    });

    expect(server.requests[1]?.validators).toEqual({ etag: '"v1"' });
    expect(titlesOf(forced.jobs)).toEqual(["a1"]);
    expect(forced.sources[0]).toMatchObject({ requests: 1, pages: { unchanged: 1 } });
  });

  it("answers from the cache alone in mode cached, however old, and reports what is missing", async () => {
    const server = fakeServer(() => ok({ titles: ["a1"] }));
    const clock = fakeClock();
    const store = memoryCacheStore();
    const twoCompanies = { example: { companies: [{ slug: "alpha" }, { slug: "beta" }] } };

    await runSources([examplePlugin()], config, server.transport, { cache: { store, now: clock.now } });
    clock.set(100 * HOUR);
    const result = await runSources([examplePlugin()], twoCompanies, server.transport, {
      cache: { store, now: clock.now, mode: "cached" },
    });

    expect(server.requests).toHaveLength(1);
    expect(titlesOf(result.jobs)).toEqual(["a1"]);
    expect(result.sources[0]).toMatchObject({
      state: "partial",
      requests: 0,
      pages: { cache: 1 },
      cacheAgeMs: 100 * HOUR,
      errors: [{ target: "beta", code: "NOT_CACHED", message: "Example: no cached response for beta" }],
    });
  });

  it("follows pagination through the cache", async () => {
    const server = fakeServer((request) =>
      ok(request.url.endsWith("page=1") ? { titles: ["p1"], more: true } : { titles: ["p2"] }),
    );
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };

    await runSources([examplePlugin()], config, server.transport, { cache });
    const result = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(server.requests).toHaveLength(2);
    expect(titlesOf(result.jobs)).toEqual(["p1", "p2"]);
    expect(result.sources[0]).toMatchObject({ requests: 0, pages: { cache: 2 } });
  });

  it("never puts an API key sent as a header into a cache key or a stored entry, and sends it again from the cache", async () => {
    const written: string[] = [];
    const memory = memoryCacheStore();
    const recording: CacheStore = {
      get: (key) => memory.get(key),
      set: (key, value) => {
        written.push(key, value);
        return memory.set(key, value);
      },
    };
    const plugin = examplePlugin({
      requests: ({ credentials = {} }) => [
        {
          url: BOARD_URL,
          headers: { "x-api-key": credentials["api-key"] ?? "" },
          label: "alpha",
          context: { company: { slug: "alpha" } },
        },
      ],
    });
    const server = fakeServer((request) =>
      ok(request.url.endsWith("page=1") ? { titles: ["p1"], more: true } : { titles: ["p2"] }, { etag: '"v1"' }),
    );
    const clock = fakeClock();
    const keyed = { example: { credentials: { "api-key": "invented-secret-value" } } };

    await runSources([plugin], keyed, server.transport, { cache: { store: recording, now: clock.now } });
    clock.set(7 * HOUR);
    await runSources([plugin], keyed, server.transport, { cache: { store: recording, now: clock.now } });

    expect(written.length).toBeGreaterThan(0);
    expect(written.filter((text) => text.includes("invented-secret-value"))).toEqual([]);
    expect(server.requests.map((request) => request.headers["x-api-key"])).toEqual(Array(4).fill("invented-secret-value"));
  });

  it("carries on without a cache when the store fails", async () => {
    const failing: CacheStore = {
      get: () => Promise.reject(new Error("quota exceeded")),
      set: () => Promise.reject(new Error("quota exceeded")),
    };
    const server = fakeServer(() => ok({ titles: ["a1"] }));

    const result = await runSources([examplePlugin()], config, server.transport, { cache: { store: failing } });
    const writeFailing = await runSources([examplePlugin()], config, server.transport, {
      cache: { store: { get: async () => undefined, set: () => Promise.reject(new Error("read-only")) } },
    });

    expect(titlesOf(result.jobs)).toEqual(["a1"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", errors: [], pages: { loaded: 1 } });
    expect(writeFailing.sources[0]).toMatchObject({ state: "ok", errors: [] });
  });

  it("treats an unreadable stored entry as no entry", async () => {
    const server = fakeServer(() => ok({ titles: ["a1"] }));
    const garbage: CacheStore = { get: async () => '{"version":1,"jobs":"nope"}', set: async () => {} };

    const result = await runSources([examplePlugin()], config, server.transport, { cache: { store: garbage } });

    expect(server.requests).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ state: "ok", pages: { loaded: 1 } });
  });

  it("keeps aggregators fresh for 2 hours and boards for 6 by default, and takes a window per source", async () => {
    const aggregator = examplePlugin({ id: "agg", kind: "aggregator" });
    const board = examplePlugin({ id: "board" });
    const tuned = examplePlugin({ id: "tuned" });
    const runConfig = { agg: config.example, board: config.example, tuned: config.example };
    const server = fakeServer(() => ok({ titles: ["a1"] }));
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now, freshnessMs: { tuned: 30 * 60_000 } };

    await runSources([aggregator, board, tuned], runConfig, server.transport, { cache });
    clock.set(HOUR);
    const afterOneHour = await runSources([aggregator, board, tuned], runConfig, server.transport, { cache });
    clock.set(3 * HOUR);
    const afterThreeHours = await runSources([aggregator, board, tuned], runConfig, server.transport, { cache });

    expect(afterOneHour.sources.map((status) => status.requests)).toEqual([0, 0, 1]);
    expect(afterThreeHours.sources.map((status) => status.requests)).toEqual([1, 0, 1]);
  });

  it("counts the items the plugin could not read, also for pages from the cache", async () => {
    const server = fakeServer(() => ok({ titles: ["a1", 42, null] }));
    const cache: CacheOptions = { store: memoryCacheStore(), now: () => 0 };

    const loaded = await runSources([examplePlugin()], config, server.transport, { cache });
    const cached = await runSources([examplePlugin()], config, server.transport, { cache });

    expect(loaded.sources[0]).toMatchObject({ jobs: 1, dropped: 2 });
    expect(cached.sources[0]).toMatchObject({ jobs: 1, dropped: 2, pages: { cache: 1 } });
  });

  it("revalidates at the fallback URL that answered last time", async () => {
    const plugin = examplePlugin({
      requests: () => [
        {
          url: "https://us.example.test/alpha",
          fallbacks: ["https://eu.example.test/alpha"],
          label: "alpha",
          context: { company: { slug: "alpha" } },
        },
      ],
    });
    const server = fakeServer((request) =>
      request.url.startsWith("https://eu.") ? ok({ titles: ["eu1"] }) : { status: 404, text: "", headers: {}, bytes: 0 },
    );
    const clock = fakeClock();
    const cache: CacheOptions = { store: memoryCacheStore(), now: clock.now };

    await runSources([plugin], {}, server.transport, { cache });
    clock.set(7 * HOUR);
    await runSources([plugin], {}, server.transport, { cache });

    expect(server.requests.map((request) => request.url)).toEqual([
      "https://us.example.test/alpha",
      "https://eu.example.test/alpha",
      "https://eu.example.test/alpha",
    ]);
  });
});

describe("runSources and expired cache entries", () => {
  const DAY = 24 * HOUR;
  const plugins = [examplePlugin()];
  const slugs = (...names: string[]) => ({ example: { companies: names.map((slug) => ({ slug })) } });
  const server = () => fakeServer(() => ok({ titles: ["t"] }));

  it("removes listing entries older than 30 days at the start of a run and keeps younger ones", async () => {
    const { transport } = server();
    const clock = fakeClock();
    const store = memoryCacheStore();
    const cache = (mode?: CacheOptions["mode"]): CacheOptions => ({ store, now: clock.now, ...(mode ? { mode } : {}) });

    await runSources(plugins, config, transport, { cache: cache() });
    clock.set(20 * DAY);
    await runSources(plugins, slugs("beta"), transport, { cache: cache() });
    clock.set(35 * DAY);
    await runSources(plugins, slugs("gamma"), transport, { cache: cache() });
    const offline = await runSources(plugins, slugs("alpha", "beta", "gamma"), transport, { cache: cache("cached") });

    expect(offline.sources[0]?.errors).toEqual([expect.objectContaining({ target: "alpha", code: "NOT_CACHED" })]);
    expect(offline.sources[0]).toMatchObject({ jobs: 1, pages: { cache: 2 } });
  });

  it("takes the retention from the cache options", async () => {
    const { transport } = server();
    const clock = fakeClock();
    const store = memoryCacheStore();

    await runSources(plugins, config, transport, { cache: { store, now: clock.now, retentionMs: DAY } });
    clock.set(2 * DAY);
    await runSources(plugins, slugs("beta"), transport, { cache: { store, now: clock.now, retentionMs: DAY } });
    const offline = await runSources(plugins, config, transport, { cache: { store, now: clock.now, mode: "cached" } });

    expect(offline.sources[0]).toMatchObject({ state: "error", errors: [{ code: "NOT_CACHED" }] });
  });

  it("removes entries it cannot read", async () => {
    const { transport } = server();
    const clock = fakeClock();
    const store = memoryCacheStore();
    await store.set("junk", "not json");

    await runSources(plugins, config, transport, { cache: { store, now: clock.now } });
    clock.set(31 * DAY);
    await runSources(plugins, {}, transport, { cache: { store, now: clock.now } });

    expect(await store.get("junk")).toBeUndefined();
  });

  it("leaves entries of another format version to the program that wrote them", async () => {
    const { transport } = server();
    const store = memoryCacheStore();
    const foreign = JSON.stringify({ version: 99, fetchedAt: 0, anything: true });
    await store.set("foreign", foreign);

    await runSources(plugins, {}, transport, { cache: { store, now: () => 90 * DAY } });

    expect(await store.get("foreign")).toBe(foreign);
  });

  it("keeps everything in mode cached, which only reads", async () => {
    const { transport } = server();
    const clock = fakeClock();
    const store = memoryCacheStore();

    await runSources(plugins, config, transport, { cache: { store, now: clock.now } });
    clock.set(90 * DAY);
    await runSources(plugins, {}, transport, { cache: { store, now: clock.now, mode: "cached" } });
    const offline = await runSources(plugins, config, transport, { cache: { store, now: clock.now, mode: "cached" } });

    expect(offline.sources[0]).toMatchObject({ state: "ok", jobs: 1 });
  });

  it("carries on when the store cannot prune", async () => {
    const { transport } = server();
    const inner = memoryCacheStore();
    const store: CacheStore = { ...inner, prune: async () => { throw new Error("disk gone"); } };

    const result = await runSources(plugins, config, transport, { cache: { store } });

    expect(result.sources[0]).toMatchObject({ state: "ok", jobs: 1 });
  });
});

