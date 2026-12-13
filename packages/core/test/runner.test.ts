import { describe, expect, it } from "vitest";
import {
  JobRadarError,
  jobSummary,
  runSources,
  type SourcePlugin,
  type SourceRequest,
  type Transport,
  type TransportRequest,
} from "@job-radar/core";

/** Answers by exact URL with a status and a body; unknown URLs get 404. Records every request. */
function fakeTransport(routes: Record<string, { status: number; body?: unknown } | Error>) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const route = routes[request.url];
    if (route instanceof Error) throw route;
    if (!route) return { status: 404, text: "", headers: {}, bytes: 0 };
    const text = typeof route.body === "string" ? route.body : JSON.stringify(route.body ?? null);
    return { status: route.status, text, headers: {}, bytes: text.length };
  };
  return { transport, requests };
}

const ok = (body: unknown) => ({ status: 200, body });

/**
 * An invented board source: GET https://example.test/<slug>?page=<n> answers
 * `{ titles: string[], more: boolean }`.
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
      const titles = (body as { titles: string[] }).titles;
      const slug = context.company?.slug ?? "";
      return {
        jobs: titles.map((title) =>
          jobSummary({ source: "example", nativeId: `${slug}-${title}`, company: slug, title, url: `https://example.test/${slug}/${title}` }),
        ),
      };
    },
    next(body, request: SourceRequest, page) {
      if (!(body as { more: boolean }).more) return undefined;
      const slug = request.context?.company?.slug ?? "";
      return { ...request, url: pageUrl(slug, page + 1) };
    },
    ...overrides,
  };
}

const titlesOf = (jobs: { title: string }[]) => jobs.map((job) => job.title);

describe("runSources", () => {
  it("returns the jobs of every configured company and an ok status per source", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": ok({ titles: ["a1", "a2"], more: false }),
      "https://example.test/beta?page=1": ok({ titles: ["b1"], more: false }),
    });

    const result = await runSources(
      [examplePlugin()],
      { example: { companies: [{ slug: "alpha" }, { slug: "beta" }] } },
      transport,
    );

    expect(titlesOf(result.jobs)).toEqual(["a1", "a2", "b1"]);
    expect(result.jobs[0]).toMatchObject({ id: "example:alpha-a1", source: "example", company: "alpha" });
    expect(result.sources).toEqual([
      {
        source: "example",
        label: "Example",
        kind: "board",
        state: "ok",
        jobs: 3,
        requests: 2,
        pages: { cache: 0, unchanged: 0, loaded: 2, old: 0 },
        bytes: 65,
        dropped: 0,
        errors: [],
        openPositions: [
          { company: "name:alpha", open: 2 },
          { company: "name:beta", open: 1 },
        ],
        quality: { postings: 3, withoutLocation: 1, withoutDate: 1, withoutText: "not-measured" },
      },
    ]);
  });

  it("reports a 401 as a missing or refused token, once for the source and without retrying", async () => {
    const { transport, requests } = fakeTransport({
      "https://example.test/alpha?page=1": { status: 401 },
      "https://example.test/beta?page=1": { status: 401 },
    });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }, { slug: "beta" }] } }, transport);

    expect(requests).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({ state: "error", jobs: 0 });
    expect(result.sources[0]?.errors).toEqual([
      { target: "example", code: "UNAUTHORIZED", message: "Example answered with HTTP 401: it requires a token or key that is missing or not accepted" },
    ]);
  });

  it("keeps the other companies' jobs when only one board answers 401", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": { status: 401 },
      "https://example.test/beta?page=1": ok({ titles: ["b1"], more: false }),
    });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }, { slug: "beta" }] } }, transport);

    expect(titlesOf(result.jobs)).toEqual(["b1"]);
    expect(result.sources[0]).toMatchObject({ state: "partial" });
    expect(result.sources[0]?.errors).toMatchObject([{ target: "alpha", code: "UNAUTHORIZED" }]);
  });

  it("follows pagination until the source has no next page", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": ok({ titles: ["p1"], more: true }),
      "https://example.test/alpha?page=2": ok({ titles: ["p2"], more: true }),
      "https://example.test/alpha?page=3": ok({ titles: ["p3"], more: false }),
    });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(titlesOf(result.jobs)).toEqual(["p1", "p2", "p3"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", requests: 3 });
  });

  it("stops at the hard page limit and says so", async () => {
    const endless: Transport = async (request) => {
      const page = new URL(request.url).searchParams.get("page") ?? "";
      const text = JSON.stringify({ titles: [`p${page}`], more: true });
      return { status: 200, text, headers: {}, bytes: text.length };
    };

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, endless, {
      maxPages: 3,
    });

    expect(titlesOf(result.jobs)).toEqual(["p1", "p2", "p3"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", requests: 3, note: "Stopped after 3 pages for alpha" });
  });

  it.each([0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects maxPages %s with a clear error", async (maxPages) => {
    const { transport, requests } = fakeTransport({});

    const error = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, transport, {
      maxPages,
    }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "INVALID_OPTION", message: expect.stringContaining("maxPages") });
    expect(requests).toHaveLength(0);
  });

  it("tries the fallback URL when the first one answers 404", async () => {
    const plugin = examplePlugin({
      requests: () => [
        { url: "https://us.example.test/alpha", fallbacks: ["https://eu.example.test/alpha"], label: "alpha", context: { company: { slug: "alpha" } } },
      ],
    });
    const { transport, requests } = fakeTransport({
      "https://eu.example.test/alpha": ok({ titles: ["eu1"], more: false }),
    });

    const result = await runSources([plugin], {}, transport);

    expect(titlesOf(result.jobs)).toEqual(["eu1"]);
    expect(requests.map((request) => request.url)).toEqual(["https://us.example.test/alpha", "https://eu.example.test/alpha"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", requests: 2 });
  });

  it("reports a source whose every request failed as an error, with code and target", async () => {
    const { transport } = fakeTransport({ "https://example.test/alpha?page=1": { status: 503 } });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(result.jobs).toEqual([]);
    expect(result.sources[0]).toMatchObject({
      state: "error",
      jobs: 0,
      requests: 1,
      errors: [{ target: "alpha", code: "NETWORK", message: "Example answered with HTTP 503" }],
    });
  });

  it("reports a board that does not exist as BOARD_NOT_FOUND", async () => {
    const { transport } = fakeTransport({});

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "gone" }] } }, transport);

    expect(result.sources[0]?.errors).toEqual([
      { target: "gone", code: "BOARD_NOT_FOUND", message: 'No Example job board for "gone"' },
    ]);
  });

  it("runs the other companies when the plugin refuses one of them, and names the refused company", async () => {
    const plugin = examplePlugin({
      requests: ({ companies = [] }) =>
        companies.map((company) => {
          if (company.slug.includes("_")) throw new JobRadarError("INVALID_CONFIG", `Example: invalid slug ${JSON.stringify(company.slug)}`);
          return { url: `https://example.test/${company.slug}?page=1`, label: company.slug, context: { company } };
        }),
    });
    const { transport } = fakeTransport({
      "https://example.test/good-one?page=1": ok({ titles: ["A"], more: false }),
      "https://example.test/good-two?page=1": ok({ titles: ["B"], more: false }),
    });
    const run = await runSources(
      [plugin],
      { example: { companies: [{ slug: "good-one" }, { slug: "bad_one" }, { slug: "good-two" }] } },
      transport,
    );
    const status = run.sources[0]!;
    expect(status.state).toBe("partial");
    expect(status.jobs).toBe(2);
    expect(status.errors).toEqual([{ target: "bad_one", code: "INVALID_CONFIG", message: 'Example: invalid slug "bad_one"' }]);
  });

  it("reports every refused company when all are refused, and does not retry other plugin errors", async () => {
    let calls = 0;
    const refusing = examplePlugin({
      requests: ({ companies = [] }) => {
        calls++;
        throw new JobRadarError("INVALID_CONFIG", `Example: invalid slug ${JSON.stringify(companies[0]?.slug)}`);
      },
    });
    const config = { example: { companies: [{ slug: "a_1" }, { slug: "b_2" }] } };
    const all = (await runSources([refusing], config, fakeTransport({}).transport)).sources[0]!;
    expect(all.state).toBe("error");
    expect(all.errors.map((error) => error.target)).toEqual(["a_1", "b_2"]);

    calls = 0;
    const buggy = examplePlugin({
      requests: () => {
        calls++;
        throw new TypeError("boom");
      },
    });
    const bug = (await runSources([buggy], config, fakeTransport({}).transport)).sources[0]!;
    expect(calls).toBe(1);
    expect(bug.errors[0]).toMatchObject({ code: "PLUGIN_ERROR" });
  });

  it("keeps the jobs that loaded and reports the source as partial when some requests fail", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": ok({ titles: ["a1"], more: false }),
      "https://example.test/beta?page=1": new TypeError("socket hang up"),
      "https://example.test/gamma?page=1": { status: 200, body: "<html>maintenance</html>" },
    });

    const result = await runSources(
      [examplePlugin()],
      { example: { companies: [{ slug: "alpha" }, { slug: "beta" }, { slug: "gamma" }] } },
      transport,
    );

    expect(titlesOf(result.jobs)).toEqual(["a1"]);
    expect(result.sources[0]).toMatchObject({
      state: "partial",
      jobs: 1,
      errors: [
        { target: "beta", code: "NETWORK" },
        { target: "gamma", code: "UNEXPECTED_RESPONSE", message: "Response from example.test is not JSON" },
      ],
    });
  });

  it("skips a source that reports why it cannot run, without sending a request", async () => {
    const { transport, requests } = fakeTransport({});
    const plugin = examplePlugin({ skip: (config) => (config.credentials?.["api-key"] ? undefined : "no key") });

    const result = await runSources([plugin], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(requests).toEqual([]);
    expect(result.sources[0]).toMatchObject({ state: "skipped", note: "no key", requests: 0 });
  });

  it("skips a source with nothing configured", async () => {
    const { transport } = fakeTransport({});

    const result = await runSources([examplePlugin()], {}, transport);

    expect(result.sources[0]).toMatchObject({ state: "skipped", note: "No companies or search terms configured" });
  });

  it("drops jobs the source's region filter rejects and repeated ids", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": ok({ titles: ["keep", "drop", "keep"], more: false }),
    });
    const plugin = examplePlugin({ keep: (job) => job.title !== "drop" });

    const result = await runSources([plugin], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(titlesOf(result.jobs)).toEqual(["keep"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", jobs: 1 });
  });

  it("keeps native ids apart that differ only in characters an id cannot hold", async () => {
    const { transport } = fakeTransport({
      "https://example.test/alpha?page=1": ok({ titles: ["x/y", "x_y", "x//y"], more: false }),
    });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(result.jobs.map((job) => job.id)).toEqual(["example:alpha-x%2Fy", "example:alpha-x_y", "example:alpha-x%2F%2Fy"]);
  });

  it("still runs when asked for no concurrency at all", async () => {
    const { transport } = fakeTransport({ "https://example.test/alpha?page=1": ok({ titles: ["a1"], more: false }) });

    const result = await runSources([examplePlugin()], { example: { companies: [{ slug: "alpha" }] } }, transport, {
      concurrency: 0,
    });

    expect(titlesOf(result.jobs)).toEqual(["a1"]);
  });

  it("reports a request URL that is not a URL as a network error naming it", async () => {
    const plugin = examplePlugin({ requests: () => [{ url: "not a url", label: "broken" }] });
    const failing: Transport = () => Promise.reject(new TypeError("Invalid URL"));

    const result = await runSources([plugin], {}, failing);

    expect(result.sources[0]?.errors).toEqual([
      { target: "broken", code: "NETWORK", message: "Could not reach not a url: TypeError: Invalid URL" },
    ]);
  });

  it("hands an XML source the response text and sends the plugin's method, headers and body", async () => {
    const plugin = examplePlugin({
      format: "xml",
      requests: () => [
        { url: "https://example.test/feed", method: "POST", headers: { accept: "application/xml" }, body: "q=1", label: "feed" },
      ],
      parse: (body) => ({
        jobs: [jobSummary({ source: "example", nativeId: "1", company: "x", title: String(body), url: "https://example.test/1" })],
      }),
    });
    const { transport, requests } = fakeTransport({ "https://example.test/feed": ok("<jobs/>") });

    const result = await runSources([plugin], {}, transport);

    expect(titlesOf(result.jobs)).toEqual(["<jobs/>"]);
    expect(requests).toEqual([
      { url: "https://example.test/feed", method: "POST", headers: { accept: "application/xml" }, body: "q=1" },
    ]);
  });
});

describe("runSources when a plugin's own code throws", () => {
  const boom = () => {
    throw new TypeError("cannot read properties of undefined");
  };
  const routes = { "https://example.test/alpha?page=1": ok({ titles: ["a1"], more: true }), "https://example.test/alpha?page=2": ok({ titles: ["a2"], more: false }) };

  it.each([
    ["parse", { parse: boom }],
    ["next", { next: boom }],
    ["requests", { requests: boom }],
    ["skip", { skip: boom }],
    ["keep", { keep: boom }],
    ["parse returning nothing", { parse: (() => undefined) as unknown as SourcePlugin["parse"] }],
    ["requests returning nothing", { requests: (() => undefined) as unknown as SourcePlugin["requests"] }],
  ] as const)("reports a plain error from %s as PLUGIN_ERROR with the plugin id", async (_name, overrides) => {
    const { transport } = fakeTransport(routes);

    const result = await runSources([examplePlugin(overrides)], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(result.sources[0]?.errors[0]).toMatchObject({
      code: "PLUGIN_ERROR",
      message: expect.stringContaining("example"),
    });
    expect(result.sources[0]?.state).toBe("error");
  });

  it("keeps a deliberate UNEXPECTED_RESPONSE from the plugin as it is", async () => {
    const { transport } = fakeTransport(routes);
    const odd = () => {
      throw new JobRadarError("UNEXPECTED_RESPONSE", "missing field titles");
    };

    const result = await runSources([examplePlugin({ parse: odd })], { example: { companies: [{ slug: "alpha" }] } }, transport);

    expect(result.sources[0]?.errors).toEqual([{ target: "alpha", code: "UNEXPECTED_RESPONSE", message: "missing field titles" }]);
  });
});
