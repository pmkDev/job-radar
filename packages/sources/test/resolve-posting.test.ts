import { describe, expect, it } from "vitest";
import { fetchTransport, JobRadarError, memoryCacheStore, runSources } from "@job-radar/core";
import { defaultPlugins, loadDescription, resolvePosting } from "@job-radar/sources";
import {
  ASHBY_BOARD_API,
  ashbyBoard,
  fakeTransport,
  fetchServingAshbyBoard,
  plainPostingUrl,
  postingUrl,
  transportServingAshbyBoard as transport,
} from "./support/ashby.js";

describe("resolvePosting with an Ashby URL", () => {
  it("returns the full posting in the normalized format", async () => {
    const posting = await resolvePosting(postingUrl, { transport });

    expect(posting).toEqual({
      id: "ashby:11111111-1111-4111-8111-111111111111",
      source: "ashby",
      company: "ExampleCo",
      title: "Senior Example Engineer",
      department: "Engineering",
      team: "Platform",
      employmentType: "FullTime",
      locations: ["Example City", "Remote - Example Country"],
      workModel: "hybrid",
      remote: false,
      postedOn: "2026-11-02",
      url: postingUrl,
      compensation: "€80K – €100K • Offers Equity",
      board: "ExampleCo",
      descriptionText:
        "ABOUT THE ROLE\n\nExample text about the role. Example text about the team.\n\n" +
        "Requirements:\nExample requirement one.\nExample requirement two.",
    });
  });

  it("leaves out compensation when the company publishes none", async () => {
    const posting = await resolvePosting(plainPostingUrl, { transport });
    expect(posting.title).toBe("Example Support Specialist");
    expect(posting).not.toHaveProperty("compensation");
  });

  it.each([
    ["a trailing /application path", `${postingUrl}/application`],
    ["a query string", `${postingUrl}?utm_source=newsletter`],
    ["a fragment", `${postingUrl}#apply`],
    ["a trailing slash", `${postingUrl}/`],
  ])("resolves a URL with %s to the same posting", async (_label, url) => {
    const posting = await resolvePosting(url, { transport });
    expect(posting.id).toBe("ashby:11111111-1111-4111-8111-111111111111");
    expect(posting.url).toBe(postingUrl);
  });
});

describe("resolvePosting with an unsupported input", () => {
  it.each([
    ["a board of a system without plugin", "https://apply.workable.com/acme/j/ABC123/"],
    ["an Ashby URL without a posting ID", "https://jobs.ashbyhq.com/ExampleCo"],
    ["something that is not a URL", "not a url"],
    ["an Ashby URL with a malformed escape", "https://jobs.ashbyhq.com/%E0%A4%A/x"],
  ])("rejects %s with UNSUPPORTED_URL", async (_label, url) => {
    const error = await resolvePosting(url, { transport }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNSUPPORTED_URL" });
  });
});

describe("resolvePosting when loading the board fails", () => {
  const networkDown = fetchTransport({ fetch: () => Promise.reject(new TypeError("fetch failed")) });
  const serverError = fetchTransport({ fetch: async () => new Response("oops", { status: 502 }) });

  it.each([
    ["the company has no board (404)", fakeTransport({}), "BOARD_NOT_FOUND"],
    ["the network fails", networkDown, "NETWORK"],
    ["the server answers with an error status", serverError, "NETWORK"],
    ["the body is not JSON", fakeTransport({ "*": "<html>maintenance</html>" }), "UNEXPECTED_RESPONSE"],
  ])("throws a JobRadarError when %s", async (_label, failing, code) => {
    const error = await resolvePosting(postingUrl, { transport: failing }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code });
  });
});

describe("resolvePosting when the board loads but the posting cannot be returned", () => {
  const boardWith = (jobs: unknown) => fakeTransport({ "*": JSON.stringify({ apiVersion: "1", jobs }) });

  it.each([
    ["the posting is not on the board", "https://jobs.ashbyhq.com/ExampleCo/00000000-0000-0000-0000-000000000000", transport],
    ["the posting is closed (unlisted)", "https://jobs.ashbyhq.com/ExampleCo/33333333-3333-4333-8333-333333333333", transport],
    ["the posting lacks its title", postingUrl, boardWith([{ id: "11111111-1111-4111-8111-111111111111" }])],
  ])("throws POSTING_NOT_FOUND when %s", async (_label, url, served) => {
    const error = await resolvePosting(url, { transport: served }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND" });
  });

  const [listed] = ashbyBoard().jobs;
  const { descriptionPlain: _dropped, ...withoutText } = listed;

  it.each([
    ["the board has no jobs list", fakeTransport({ "*": JSON.stringify({ apiVersion: "1" }) })],
    ["the posting lacks its full text", boardWith([withoutText])],
  ])("throws UNEXPECTED_RESPONSE when %s", async (_label, odd) => {
    const error = await resolvePosting(postingUrl, { transport: odd }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("resolvePosting through the fetch transport's limits", () => {
  it("throws NETWORK when the request exceeds the timeout", async () => {
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const error = await resolvePosting(postingUrl, {
      transport: fetchTransport({ fetch: hangingFetch, timeoutMs: 20 }),
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "NETWORK" });
    expect((error as Error).message).toMatch(/timed out after 20 ms/);
  });

  it("throws NETWORK when the connection breaks while the body is read", async () => {
    const brokenBody: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"jobs": ['));
            controller.error(new TypeError("terminated"));
          },
        }),
        { status: 200 },
      );
    const error = await resolvePosting(postingUrl, { transport: fetchTransport({ fetch: brokenBody }) }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "NETWORK" });
    expect((error as Error).message).toMatch(/^Could not reach api\.ashbyhq\.com/);
  });

  it("throws RESPONSE_TOO_LARGE when the declared size is above the limit", async () => {
    const declaredHuge: typeof fetch = async () =>
      new Response("{}", { status: 200, headers: { "content-length": "50000000" } });
    const error = await resolvePosting(postingUrl, { transport: fetchTransport({ fetch: declaredHuge }) }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("throws RESPONSE_TOO_LARGE when the body read exceeds the limit without a size header", async () => {
    const error = await resolvePosting(postingUrl, {
      transport: fetchTransport({ fetch: fetchServingAshbyBoard, maxBytes: 1000 }),
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("throws RESPONSE_TOO_LARGE when the size header understates the body", async () => {
    const understated: typeof fetch = async () =>
      new Response("x".repeat(5000), { status: 200, headers: { "content-length": "10" } });
    const error = await resolvePosting(postingUrl, {
      transport: fetchTransport({ fetch: understated, maxBytes: 1000 }),
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("loads the posting when the board fits the limit", async () => {
    const posting = await resolvePosting(postingUrl, {
      transport: fetchTransport({ fetch: fetchServingAshbyBoard, maxBytes: 100_000 }),
    });
    expect(posting.title).toBe("Senior Example Engineer");
  });
});

/** The radar tests below serve only the Ashby board, so only Ashby runs. */
const ashbyOnly = defaultPlugins.filter(({ id }) => id === "ashby");

describe("resolvePosting with a cache", () => {
  it("answers from the cache without a request while the Ashby board is fresh, and keeps it for the radar", async () => {
    const serving = fakeTransport({ [ASHBY_BOARD_API]: JSON.stringify(ashbyBoard()) });
    const cache = { store: memoryCacheStore(), now: () => 0 };

    await resolvePosting(postingUrl, { transport: serving, cache });
    const posting = await resolvePosting(postingUrl, { transport: serving, cache });
    const other = await resolvePosting(plainPostingUrl, { transport: serving, cache });
    const radar = await runSources(ashbyOnly, { ashby: { companies: [{ slug: "ExampleCo" }] } }, serving, { cache });

    expect(posting.descriptionText).toContain("Example text about the role.");
    expect(other.title).toBe("Example Support Specialist");
    expect(serving.requests).toHaveLength(1);
    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 2, requests: 0, pages: { cache: 1 } });
  });

  it("takes the full text from the cache after the board answers 304", async () => {
    let calls = 0;
    const board = JSON.stringify(ashbyBoard());
    const revalidating = async () => {
      calls++;
      return calls === 1
        ? { status: 200, text: board, headers: { etag: '"v1"' }, bytes: board.length }
        : { status: 304, text: "", headers: {}, bytes: 0 };
    };
    let time = 0;
    const cache = { store: memoryCacheStore(), now: () => time };

    await resolvePosting(postingUrl, { transport: revalidating, cache });
    time = 7 * 3_600_000;
    const posting = await resolvePosting(postingUrl, { transport: revalidating, cache });

    expect(posting.descriptionText).toContain("Example text about the role.");
    expect(calls).toBe(2);
  });
});

describe("loadDescription for a job from an Ashby board", () => {
  it("takes the full text from the board the radar loaded, without another request", async () => {
    const serving = fakeTransport({ [ASHBY_BOARD_API]: JSON.stringify(ashbyBoard()) });
    const cache = { store: memoryCacheStore(), now: () => 0 };

    const radar = await runSources(ashbyOnly, { ashby: { companies: [{ slug: "ExampleCo" }] } }, serving, { cache });
    const texts = await Promise.all(radar.jobs.map((job) => loadDescription(job, { transport: serving, cache })));

    expect(texts[0]).toContain("Example text about the role.");
    expect(texts[1]).toBe("Example text without headings. Example text that continues the paragraph.");
    expect(serving.requests).toHaveLength(1);
  });

  it("loads the job's board when its full text is not cached", async () => {
    const serving = fakeTransport({ [ASHBY_BOARD_API]: JSON.stringify(ashbyBoard()) });
    const radar = await runSources(ashbyOnly, { ashby: { companies: [{ slug: "ExampleCo" }] } }, serving);
    const [job] = radar.jobs;
    if (!job) throw new Error("fixture board lists no job");

    const text = await loadDescription(job, { transport: serving });

    expect(text).toContain("Example text about the role.");
    expect(serving.requests.map((request) => request.url)).toEqual([ASHBY_BOARD_API, ASHBY_BOARD_API]);
  });
});
