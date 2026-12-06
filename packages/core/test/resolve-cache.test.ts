import { describe, expect, it } from "vitest";
import {
  jobSummary,
  memoryCacheStore,
  resolveWith,
  runSources,
  type SourcePlugin,
  type Transport,
  type TransportRequest,
} from "@job-radar/core";

const LISTING_URL = "https://example.test/alpha/jobs";

/**
 * An invented board source whose listing (`{ ids: string[] }`) has no full text; each job's text
 * comes from https://example.test/alpha/jobs/<id> as `{ text: string }`. Postings live at
 * https://example.test/alpha/<id>.
 */
const plugin: SourcePlugin = {
  id: "example",
  label: "Example",
  kind: "board",
  site: "https://example.test",
  format: "json",
  official: true,
  terms: { url: "https://example.test/terms" },
  credentials: [],
  requests: ({ companies = [] }) =>
    companies.map((company) => ({ url: LISTING_URL, label: company.slug, context: { company } })),
  parse: (body, context) => ({
    jobs: (body as { ids: string[] }).ids.map((id) =>
      jobSummary({ source: "example", nativeId: id, company: context.company?.name ?? "alpha", title: `Job ${id}`, url: `https://example.test/alpha/${id}` }),
    ),
  }),
  descriptionRequest: (job) => ({ url: `${LISTING_URL}/${job.id.split(":")[1] ?? ""}` }),
  parseDescription: (body) => (body as { text: string }).text,
  postingFromUrl(url) {
    const [slug, nativeId] = url.pathname.split("/").filter(Boolean);
    return url.host === "example.test" && slug && nativeId ? { company: { slug }, nativeId } : undefined;
  },
};

function server(listed: string[] = ["7"]) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const id = request.url.split("/").at(-1);
    const text = JSON.stringify(request.url === LISTING_URL ? { ids: listed } : { text: `Full text of job ${id}.` });
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, requests };
}

describe("resolveWith and a cache", () => {
  it("answers a second time from the cached listing and the cached full text, without a request", async () => {
    const { transport, requests } = server();
    const cache = { store: memoryCacheStore(), now: () => 0 };

    await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport, cache });
    const posting = await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport, cache });

    expect(posting).toMatchObject({ id: "example:7", descriptionText: "Full text of job 7." });
    expect(requests.map((request) => request.url)).toEqual([LISTING_URL, `${LISTING_URL}/7`]);
  });

  it("asks the source again before it reports a posting missing from the cached listing", async () => {
    const listed = ["7"];
    const { transport, requests } = server(listed);
    const cache = { store: memoryCacheStore(), now: () => 0 };

    await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport, cache });
    listed.push("8");
    const posting = await resolveWith("https://example.test/alpha/8", { plugins: [plugin], transport, cache });

    expect(posting).toMatchObject({ id: "example:8", descriptionText: "Full text of job 8." });
    expect(requests.map((request) => request.url)).toEqual([LISTING_URL, `${LISTING_URL}/7`, LISTING_URL, `${LISTING_URL}/8`]);
  });
});

describe("resolveWith after a run with a named company", () => {
  it("finds the listing a run cached, although the URL carries no company name", async () => {
    const { transport, requests } = server();
    const cache = { store: memoryCacheStore(), now: () => 0 };
    await runSources([plugin], { example: { companies: [{ slug: "alpha", name: "Alpha Inc" }] } }, transport, { cache });
    requests.length = 0;

    const posting = await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport, cache });

    expect(posting).toMatchObject({ id: "example:7", descriptionText: "Full text of job 7." });
    expect(requests.map((request) => request.url)).toEqual([`${LISTING_URL}/7`]);
  });

  it("finds the listing a resolved URL cached when a run later names the company", async () => {
    const { transport, requests } = server();
    const cache = { store: memoryCacheStore(), now: () => 0 };
    await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport, cache });
    requests.length = 0;

    const { jobs } = await runSources([plugin], { example: { companies: [{ slug: "alpha", name: "Alpha Inc" }] } }, transport, { cache });

    expect(requests).toEqual([]);
    expect(jobs.map((job) => job.company)).toEqual(["Alpha Inc"]);
  });
});

describe("resolveWith when the full text is gone", () => {
  it("reports a 404 for the description as POSTING_NOT_FOUND, not as a missing board", async () => {
    const listingOnly: Transport = async (request) => {
      if (request.url !== LISTING_URL) return { status: 404, text: "Not Found", headers: {}, bytes: 9 };
      const text = JSON.stringify({ ids: ["7"] });
      return { status: 200, text, headers: {}, bytes: text.length };
    };

    const error = await resolveWith("https://example.test/alpha/7", { plugins: [plugin], transport: listingOnly }).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND" });
  });
});

describe("resolveWith when the plugin's own code throws", () => {
  const bad = () => {
    throw new TypeError("bad shape");
  };
  it.each([
    ["parseDescription", { parseDescription: bad }],
    ["descriptionRequest", { descriptionRequest: bad }],
    ["postingFromUrl", { postingFromUrl: bad }],
    ["requests", { requests: bad }],
  ] as const)("reports a plain error from %s as PLUGIN_ERROR", async (_name, overrides) => {
    const { transport } = server();
    const broken: SourcePlugin = { ...plugin, ...overrides };

    const error = await resolveWith("https://example.test/alpha/7", { plugins: [broken], transport }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "PLUGIN_ERROR", message: expect.stringContaining("bad shape") });
  });
});
