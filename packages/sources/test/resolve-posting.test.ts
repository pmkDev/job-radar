import { describe, expect, it } from "vitest";
import { JobRadarError } from "@job-radar/core";
import { resolvePosting } from "@job-radar/sources";
import { fakeFetch, fetchServingAshbyBoard as fetch, postingUrl } from "./support/ashby.js";

describe("resolvePosting with an Ashby URL", () => {
  it("returns the posting in the normalized format", async () => {
    const posting = await resolvePosting(postingUrl, { fetch });

    expect(posting).toEqual({
      title: "Strategy & Operations, Customer Success",
      company: "Ashby",
      location: "Remote - US",
      descriptionText: expect.stringMatching(
        /^ROLE OVERVIEW\n\nIn this Strategy and Operations, Customer Success role.*revenue growth\.$/s,
      ),
      compensation: { summary: "$168,500 – $221,875 • Offers Equity • Multiple Ranges" },
      postingUrl,
      applyUrl: `${postingUrl}/application`,
      source: "ashby",
    });
  });

  it("leaves out compensation when the company publishes none", async () => {
    const posting = await resolvePosting(
      "https://jobs.ashbyhq.com/Ashby/7d8ec4fe-50aa-4d7e-9eec-db7b2d14bcbd",
      { fetch },
    );
    expect(posting.title).toBe("Mid-Market Solutions Engineering Manager");
    expect(posting).not.toHaveProperty("compensation");
  });

  it.each([
    ["a trailing /application path", `${postingUrl}/application`],
    ["a query string", `${postingUrl}?utm_source=newsletter`],
    ["a fragment", `${postingUrl}#apply`],
    ["a trailing slash", `${postingUrl}/`],
  ])("resolves a URL with %s to the same posting", async (_label, url) => {
    const posting = await resolvePosting(url, { fetch });
    expect(posting.title).toBe("Strategy & Operations, Customer Success");
    expect(posting.postingUrl).toBe(postingUrl);
  });
});

describe("resolvePosting with an unsupported input", () => {
  it.each([
    ["another job board", "https://boards.greenhouse.io/acme/jobs/123"],
    ["an Ashby URL without a posting ID", "https://jobs.ashbyhq.com/Ashby"],
    ["something that is not a URL", "not a url"],
    ["an Ashby URL with a malformed escape", "https://jobs.ashbyhq.com/%E0%A4%A/x"],
  ])("rejects %s with UNSUPPORTED_URL", async (_label, url) => {
    const error = await resolvePosting(url, { fetch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNSUPPORTED_URL" });
  });
});

describe("resolvePosting when loading the board fails", () => {
  const networkDown: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
  const serverError: typeof fetch = async () => new Response("oops", { status: 502 });

  it.each([
    ["the company has no board (404)", fakeFetch({}), "BOARD_NOT_FOUND"],
    ["the network fails", networkDown, "NETWORK"],
    ["the server answers with an error status", serverError, "NETWORK"],
    ["the body is not JSON", fakeFetch({ "*": "<html>maintenance</html>" }), "UNEXPECTED_RESPONSE"],
  ])("throws a JobRadarError when %s", async (_label, failingFetch, code) => {
    const error = await resolvePosting(postingUrl, { fetch: failingFetch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code });
  });
});

describe("resolvePosting when the board loads but the posting cannot be returned", () => {
  const boardWith = (jobs: unknown) => fakeFetch({ "*": JSON.stringify({ apiVersion: "1", jobs }) });

  it("throws POSTING_NOT_FOUND when the posting is not (or no longer) on the board", async () => {
    const closedPosting = "https://jobs.ashbyhq.com/Ashby/00000000-0000-0000-0000-000000000000";
    const error = await resolvePosting(closedPosting, { fetch }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND" });
  });

  it.each([
    ["the board has no jobs list", fakeFetch({ "*": JSON.stringify({ apiVersion: "1" }) })],
    ["the posting lacks its title", boardWith([{ id: "d46e79d4-43fd-477f-aa06-25b604715223" }])],
  ])("throws UNEXPECTED_RESPONSE when %s", async (_label, oddFetch) => {
    const error = await resolvePosting(postingUrl, { fetch: oddFetch }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("resolvePosting limits", () => {
  it("throws NETWORK when the request exceeds the timeout", async () => {
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const error = await resolvePosting(postingUrl, { fetch: hangingFetch, timeoutMs: 20 }).catch(
      (e: unknown) => e,
    );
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
    const error = await resolvePosting(postingUrl, { fetch: brokenBody }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "NETWORK" });
    expect((error as Error).message).toMatch(/^Could not reach api\.ashbyhq\.com/);
  });

  it("throws RESPONSE_TOO_LARGE when the declared size is above the limit", async () => {
    const declaredHuge: typeof fetch = async () =>
      new Response("{}", { status: 200, headers: { "content-length": "50000000" } });
    const error = await resolvePosting(postingUrl, { fetch: declaredHuge }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("throws RESPONSE_TOO_LARGE when the body read exceeds the limit without a size header", async () => {
    const error = await resolvePosting(postingUrl, { fetch, maxBytes: 1000 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("throws RESPONSE_TOO_LARGE when the size header understates the body", async () => {
    const understated: typeof fetch = async () =>
      new Response("x".repeat(5000), { status: 200, headers: { "content-length": "10" } });
    const error = await resolvePosting(postingUrl, { fetch: understated, maxBytes: 1000 }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("loads the posting when the board fits the limit", async () => {
    const posting = await resolvePosting(postingUrl, { fetch, maxBytes: 100_000 });
    expect(posting.title).toBe("Strategy & Operations, Customer Success");
  });
});
