import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findRegion, inRegion, JobRadarError, type RegionDefinition } from "@job-radar/core";
import { remotivePlugin } from "@job-radar/sources/remotive";

interface Feed {
  jobs: Record<string, unknown>[];
  [key: string]: unknown;
}

const feedText = readFileSync(new URL("./fixtures/remotive-jobs.json", import.meta.url), "utf8");
const feed = (): Feed => JSON.parse(feedText) as Feed;
const context = {};

describe("Remotive plugin: requests", () => {
  it("asks for the newest 200 jobs in one request, whatever the region", () => {
    const expected = [{ url: "https://remotive.com/api/remote-jobs?limit=200", label: "newest jobs" }];
    expect(remotivePlugin.requests({})).toEqual(expected);
    expect(remotivePlugin.requests({ searchTerms: ["engineer"], companies: [{ slug: "acme" }] })).toEqual(expected);
  });

  it("has no follow-up pages", () => {
    expect(remotivePlugin.next).toBeUndefined();
  });
});

describe("Remotive plugin: parse", () => {
  it("turns the readable entries into remote job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = remotivePlugin.parse(feed(), context);

    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(4);
    expect(jobs[0]).toEqual({
      id: "remotive:710001",
      source: "remotive",
      company: "Beispiel Werke GmbH",
      title: "Sample Developer",
      department: "Software Development",
      employmentType: "full-time",
      locations: ["Germany"],
      workModel: "remote",
      remote: true,
      postedOn: "2026-12-05",
      url: "https://remotive.com/remote-jobs/software-dev/sample-developer-710001",
      compensation: "€50k - €70k",
    });
  });

  it("keeps the Remotive URL unchanged as the job's link", () => {
    const { jobs } = remotivePlugin.parse(feed(), context);
    expect(jobs.map(({ url }) => new URL(url).hostname)).toEqual(Array(4).fill("remotive.com"));
  });

  it("splits the required location into places", () => {
    const { jobs } = remotivePlugin.parse(feed(), context);
    expect(jobs[1]).toMatchObject({ locations: ["Europe", "UK"], employmentType: "contract" });
    expect(jobs[1]).not.toHaveProperty("compensation");
  });

  it("leaves out an unreadable date, a missing salary and an empty location", () => {
    const { jobs } = remotivePlugin.parse(feed(), context);
    expect(jobs[2]).toMatchObject({ locations: ["Worldwide"], remote: true, employmentType: "part-time" });
    expect(jobs[2]).not.toHaveProperty("postedOn");
    expect(jobs[2]).not.toHaveProperty("compensation");
    expect(jobs[3]).toMatchObject({ locations: [], remote: true, postedOn: "2026-12-03" });
  });

  it("keeps a composite place such as USA/Canada as one place", () => {
    const body = { jobs: [{ ...feed().jobs[0], id: 1, candidate_required_location: "USA/Canada" }] };
    expect(remotivePlugin.parse(body, context).jobs[0]).toMatchObject({ locations: ["USA/Canada"] });
  });

  it("passes the region filter by its place, and for a job without a place only where the region allows remote jobs without one", () => {
    const { jobs } = remotivePlugin.parse(feed(), context);
    const region = (id: string) => findRegion(id) as RegionDefinition;
    const [germany, europe, worldwide, noPlace] = jobs as [(typeof jobs)[number], (typeof jobs)[number], (typeof jobs)[number], (typeof jobs)[number]];
    expect(inRegion(germany, region("dach"))).toBe(true);
    expect(inRegion(europe, region("dach"))).toBe(false);
    expect(inRegion(worldwide, region("dach-or-remote"))).toBe(true);
    expect(inRegion(noPlace, region("dach-or-remote"))).toBe(true);
    expect(inRegion(noPlace, region("remote-worldwide"))).toBe(true);
    expect(inRegion(noPlace, region("dach"))).toBe(false);
  });

  it("rejects a response without a jobs list", () => {
    expect(() => remotivePlugin.parse({ message: "nope" }, context)).toThrow(JobRadarError);
    expect(() => remotivePlugin.parse(null, context)).toThrow(/Unexpected Remotive response/);
  });
});

describe("Remotive plugin: parseDescription", () => {
  const { jobs } = remotivePlugin.parse(feed(), context);

  it("returns the listing's HTML text as plain text with paragraphs and bullets", () => {
    expect(remotivePlugin.parseDescription?.(feed(), jobs[0] as never)).toBe(
      "We build examples & more.\nYour tasks\n• Write examples\n• Review examples\nLine one\nLine two",
    );
  });

  it("returns undefined for a job that is not in the listing", () => {
    expect(remotivePlugin.parseDescription?.({ ...feed(), jobs: [] }, jobs[0] as never)).toBeUndefined();
  });

  it("fails when the job is in the listing without a text", () => {
    expect(() => remotivePlugin.parseDescription?.(feed(), jobs[3] as never)).toThrow(JobRadarError);
  });
});

describe("Remotive plugin: declaration", () => {
  it("credits Remotive with a link, as its terms ask, and needs no credentials", () => {
    expect(remotivePlugin).toMatchObject({
      id: "remotive",
      kind: "aggregator",
      format: "json",
      official: true,
      site: "https://remotive.com",
      terms: { attribution: { url: "https://remotive.com" } },
      credentials: [],
    });
    expect(remotivePlugin.terms.attribution?.text).toContain("Remotive");
  });

  it("is called from browsers, since the API allows any origin", () => {
    expect(remotivePlugin.cors).not.toBe(false);
  });
});
