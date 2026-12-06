import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findRegion, JobRadarError, type RegionDefinition } from "@job-radar/core";
import { jobicyPlugin } from "@job-radar/sources/jobicy";

interface Feed {
  jobs: Record<string, unknown>[];
  [key: string]: unknown;
}

const feedText = readFileSync(new URL("./fixtures/jobicy-feed.json", import.meta.url), "utf8");
const feed = (): Feed => JSON.parse(feedText) as Feed;
const context = {};

describe("Jobicy plugin: requests", () => {
  const region = (id: string) => findRegion(id) as RegionDefinition;
  const geos = (regionId?: string) =>
    jobicyPlugin.requests(regionId ? { region: region(regionId) } : {}).map(({ url }) => new URL(url).searchParams.get("geo"));

  it("asks for the newest 100 jobs of every place without a region", () => {
    expect(jobicyPlugin.requests({})).toEqual([{ url: "https://jobicy.com/api/v2/remote-jobs?count=100", label: "all" }]);
  });

  it("asks for 100 jobs per geo value of the region", () => {
    expect(jobicyPlugin.requests({ region: region("dach") }).map(({ url, label }) => ({ url, label }))).toEqual(
      ["germany", "austria", "switzerland"].map((geo) => ({
        url: `https://jobicy.com/api/v2/remote-jobs?count=100&geo=${geo}`,
        label: geo,
      })),
    );
  });

  it.each([
    ["dach-or-remote", ["germany", "austria", "switzerland", "europe", "anywhere"]],
    ["germany", ["germany"]],
    ["europe", ["europe"]],
    ["us", ["usa"]],
    ["remote-worldwide", ["anywhere"]],
  ])("translates the region %s into its geo values", (id, expected) => {
    expect(geos(id)).toEqual(expected);
  });

  it("asks without a geo value for a region of the user's own", () => {
    for (const id of ["texas", "constructor", "dach"]) {
      const own: RegionDefinition = { id, label: id, places: ["Austin"] };
      expect(jobicyPlugin.requests({ region: own }).map(({ url }) => new URL(url).searchParams.has("geo"))).toEqual([false]);
    }
  });

  it("has no follow-up pages", () => {
    expect(jobicyPlugin.next).toBeUndefined();
  });
});

describe("Jobicy plugin: parse", () => {
  it("turns the readable entries into remote job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = jobicyPlugin.parse(feed(), context);

    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(4);
    expect(jobs[0]).toEqual({
      id: "jobicy:900001",
      source: "jobicy",
      company: "Example Works GmbH",
      title: "Example Engineer",
      department: "Engineering",
      employmentType: "Full-Time",
      locations: ["Germany"],
      workModel: "remote",
      remote: true,
      postedOn: "2026-12-05",
      url: "https://jobicy.com/jobs/900001-example-engineer",
      compensation: "50000–70000 EUR yearly",
    });
  });

  it("splits the geo list into locations and joins job types", () => {
    const { jobs } = jobicyPlugin.parse(feed(), context);
    expect(jobs[1]).toMatchObject({ locations: ["Europe", "UK"], employmentType: "Contract, Part-Time", compensation: "from 40000 EUR yearly" });
    expect(jobs[1]).not.toHaveProperty("department");
  });

  it("leaves out an unreadable date and a missing salary", () => {
    const { jobs } = jobicyPlugin.parse(feed(), context);
    expect(jobs[2]).toMatchObject({ locations: ["Anywhere"], remote: true });
    expect(jobs[2]).not.toHaveProperty("postedOn");
    expect(jobs[2]).not.toHaveProperty("compensation");
  });

  it("treats a salary of 0 as not given", () => {
    const body = { jobs: [{ ...feed().jobs[0], salaryMin: "0", salaryMax: 0 }, { ...feed().jobs[0], id: 1, salaryMin: 0, salaryMax: "70000" }, { ...feed().jobs[0], id: 2, salaryMin: "n/a", salaryMax: "-5" }] };
    const { jobs } = jobicyPlugin.parse(body, context);
    expect(jobs[0]).not.toHaveProperty("compensation");
    expect(jobs[1]).toMatchObject({ compensation: "up to 70000 EUR yearly" });
    expect(jobs[2]).not.toHaveProperty("compensation");
  });

  it("rejects a response without a jobs list", () => {
    expect(() => jobicyPlugin.parse({ message: "nope" }, context)).toThrow(JobRadarError);
    expect(() => jobicyPlugin.parse(null, context)).toThrow(/Unexpected Jobicy response/);
  });
});

describe("Jobicy plugin: parseDescription", () => {
  const { jobs } = jobicyPlugin.parse(feed(), context);

  it("returns the listing's HTML text as plain text with paragraphs and bullets", () => {
    expect(jobicyPlugin.parseDescription?.(feed(), jobs[0] as never)).toBe(
      "We build examples & more.\nYour tasks\n• Write examples\n• Review examples\nLine one\nLine two",
    );
  });

  it("returns undefined for a job that is not in the listing", () => {
    expect(jobicyPlugin.parseDescription?.({ ...feed(), jobs: [] }, jobs[0] as never)).toBeUndefined();
  });

  it("fails when the job is in the listing without a text", () => {
    expect(() => jobicyPlugin.parseDescription?.(feed(), jobs[3] as never)).toThrow(JobRadarError);
  });
});

describe("Jobicy plugin: declaration", () => {
  it("credits Jobicy with a link, as its terms ask, and needs no credentials", () => {
    expect(jobicyPlugin).toMatchObject({
      id: "jobicy",
      kind: "aggregator",
      format: "json",
      official: true,
      site: "https://jobicy.com",
      terms: { attribution: { url: "https://jobicy.com" } },
      credentials: [],
    });
    expect(jobicyPlugin.terms.attribution?.text).toContain("Jobicy");
  });
});
