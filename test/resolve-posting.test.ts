import { describe, expect, it } from "vitest";
import { JobRadarError, resolvePosting } from "../src/index.js";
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
