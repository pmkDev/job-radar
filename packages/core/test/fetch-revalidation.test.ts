import { describe, expect, it } from "vitest";
import { fetchTransport, jobSummary, memoryCacheStore, runSources, type SourcePlugin } from "@job-radar/core";
import { nodeTransport } from "@job-radar/core/node";

const HOUR = 3_600_000;
const BOARD_URL = "https://example.test/alpha";
const LAST_MODIFIED = "Sat, 05 Dec 2026 18:00:00 GMT";

/** An invented board source with one request that answers `{ titles: string[] }`. */
const plugin: SourcePlugin = {
  id: "example",
  label: "Example",
  kind: "board",
  site: "https://example.test",
  format: "json",
  official: true,
  terms: { url: "https://example.test/terms" },
  credentials: [],
  requests: () => [{ url: BOARD_URL, headers: { accept: "application/json" }, label: "alpha" }],
  parse: (body) => ({
    jobs: (body as { titles: string[] }).titles.map((title) =>
      jobSummary({ source: "example", nativeId: title, company: "alpha", title, url: `${BOARD_URL}/${title}` }),
    ),
  }),
};

/**
 * A fetch that serves the board with validators the first time and answers 304 to a request that
 * sends them back. Records what each call asked for.
 */
function revalidatingFetch() {
  const calls: { headers: Headers; cache: unknown }[] = [];
  const doFetch: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    // `cache` is not in Node's RequestInit type, but browsers read it.
    calls.push({ headers, cache: (init as { cache?: unknown } | undefined)?.cache });
    if (headers.get("if-none-match") === '"v1"') return new Response(null, { status: 304 });
    return new Response(JSON.stringify({ titles: ["a1"] }), {
      status: 200,
      headers: { etag: '"v1"', "last-modified": LAST_MODIFIED },
    });
  };
  return { doFetch, calls };
}

async function runTwice(transport: Parameters<typeof runSources>[2]) {
  let time = 0;
  const cache = { store: memoryCacheStore(), now: () => time };
  await runSources([plugin], {}, transport, { cache });
  time = 7 * HOUR;
  return runSources([plugin], {}, transport, { cache });
}

describe("revalidation over fetch", () => {
  it("sends the validators with Cache-Control max-age=0 from the Node transport, and takes 304 as unchanged", async () => {
    const { doFetch, calls } = revalidatingFetch();

    const second = await runTwice(nodeTransport({ fetch: doFetch }));

    const revalidation = calls[1]?.headers;
    expect(revalidation?.get("if-none-match")).toBe('"v1"');
    expect(revalidation?.get("if-modified-since")).toBe(LAST_MODIFIED);
    expect(revalidation?.get("cache-control")).toBe("max-age=0");
    expect(revalidation?.get("accept")).toBe("application/json");
    expect(calls[1]?.cache).toBeUndefined();
    expect(second.jobs.map((job) => job.title)).toEqual(["a1"]);
    expect(second.sources[0]).toMatchObject({ state: "ok", pages: { unchanged: 1 } });
  });

  it("leaves If-* headers out in the browser and asks the browser cache to revalidate instead", async () => {
    const { doFetch, calls } = revalidatingFetch();

    const second = await runTwice(fetchTransport({ fetch: doFetch }));

    expect(calls.map((call) => call.cache)).toEqual([undefined, "no-cache"]);
    expect([...calls[1]!.headers.keys()]).toEqual(["accept"]);
    expect(second.sources[0]).toMatchObject({ state: "ok", pages: { loaded: 1 } });
  });
});
