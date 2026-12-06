import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JobRadarError, type SourceRequest } from "@job-radar/core";
import { arbeitnowPlugin } from "@job-radar/sources/arbeitnow";

interface Page {
  data: Record<string, unknown>[];
  links: { next: string | null };
  meta: Record<string, unknown>;
}

const pageText = readFileSync(new URL("./fixtures/arbeitnow-page.json", import.meta.url), "utf8");
const page = (): Page => JSON.parse(pageText) as Page;
const context = {};

describe("Arbeitnow plugin: requests and paging", () => {
  const [first] = arbeitnowPlugin.requests({});

  it("asks for the newest page first", () => {
    expect(arbeitnowPlugin.requests({})).toEqual([
      { url: "https://www.arbeitnow.com/api/job-board-api?page=1", label: "newest pages" },
    ]);
  });

  it("follows the pages one by one while the source has more", () => {
    const second = arbeitnowPlugin.next?.(page(), first as SourceRequest, 1);
    expect(second).toMatchObject({ url: "https://www.arbeitnow.com/api/job-board-api?page=2" });
  });

  it("stops after the default of 10 pages", () => {
    expect(arbeitnowPlugin.next?.(page(), first as SourceRequest, 9)).toMatchObject({
      url: "https://www.arbeitnow.com/api/job-board-api?page=10",
    });
    expect(arbeitnowPlugin.next?.(page(), first as SourceRequest, 10)).toBeUndefined();
  });

  it("stops at the last page and at an empty page", () => {
    const last = { ...page(), links: { next: null } };
    expect(arbeitnowPlugin.next?.(last, first as SourceRequest, 1)).toBeUndefined();
    expect(arbeitnowPlugin.next?.({ ...page(), data: [] }, first as SourceRequest, 1)).toBeUndefined();
  });
});

describe("Arbeitnow plugin: parse", () => {
  it("turns the readable entries into job summaries and counts the one it cannot read", () => {
    const { jobs, dropped } = arbeitnowPlugin.parse(page(), context);

    expect(dropped).toBe(1);
    expect(jobs).toHaveLength(4);
    expect(jobs[0]).toEqual({
      id: "arbeitnow:example-engineer-berlin-100001",
      source: "arbeitnow",
      company: "Example Works GmbH",
      title: "Example Engineer (m/w/d)",
      department: "Engineering",
      employmentType: "Unbefristeter arbeitsvertrag, berufseinstieg",
      locations: ["Berlin"],
      workModel: "unknown",
      remote: false,
      postedOn: "2026-12-05",
      url: "https://www.arbeitnow.com/jobs/companies/example-works-gmbh/example-engineer-berlin-100001",
    });
  });

  it("reads the remote flag and 'Homeoffice' in the location as remote", () => {
    const { jobs } = arbeitnowPlugin.parse(page(), context);
    expect(jobs[1]).toMatchObject({ workModel: "remote", remote: true });
    expect(jobs[2]).toMatchObject({ workModel: "remote", remote: true, locations: ["Homeoffice (Example Region)"] });
    expect(jobs[3]).toMatchObject({ remote: false });
  });

  it("rejects a response without a data list", () => {
    expect(() => arbeitnowPlugin.parse({ message: "nope" }, context)).toThrow(JobRadarError);
    expect(() => arbeitnowPlugin.parse(null, context)).toThrow(/Unexpected Arbeitnow response/);
  });
});

describe("Arbeitnow plugin: keep", () => {
  const { jobs } = arbeitnowPlugin.parse(page(), context);

  it("keeps jobs in the DACH region and remote jobs, and drops the rest", () => {
    expect(jobs.map((job) => arbeitnowPlugin.keep?.(job, {}))).toEqual([true, true, true, false]);
  });
});

describe("Arbeitnow plugin: parseDescription", () => {
  const { jobs } = arbeitnowPlugin.parse(page(), context);

  it("returns the listing's HTML text as plain text with paragraphs and bullets", () => {
    expect(arbeitnowPlugin.parseDescription?.(page(), jobs[0] as never)).toBe(
      "We build examples & more.\nYour tasks\n• Write examples\n• Review examples\nLine one\nLine two",
    );
  });

  it("returns undefined for a job that is not on the page", () => {
    expect(arbeitnowPlugin.parseDescription?.({ ...page(), data: [] }, jobs[0] as never)).toBeUndefined();
  });

  it("fails when the job is on the page without a text", () => {
    const body = page();
    delete body.data[0]?.["description"];
    expect(() => arbeitnowPlugin.parseDescription?.(body, jobs[0] as never)).toThrow(JobRadarError);
  });
});

describe("Arbeitnow plugin: declaration", () => {
  it("links back to Arbeitnow, as its terms ask, and needs no credentials", () => {
    expect(arbeitnowPlugin).toMatchObject({
      id: "arbeitnow",
      kind: "aggregator",
      format: "json",
      official: true,
      site: "https://www.arbeitnow.com",
      terms: {
        url: "https://www.arbeitnow.com/blog/job-board-api",
        attribution: { url: "https://www.arbeitnow.com" },
      },
      credentials: [],
    });
    expect(arbeitnowPlugin.terms.attribution?.text).toContain("Arbeitnow");
  });
});
