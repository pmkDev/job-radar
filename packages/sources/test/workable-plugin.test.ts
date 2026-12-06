import { describe, expect, it } from "vitest";
import { JobRadarError, runSources } from "@job-radar/core";
import { defaultPlugins, loadDescription, resolvePosting } from "@job-radar/sources";
import { workablePlugin } from "@job-radar/sources/workable";
import { fakeTransport } from "./support/ashby.js";
import { WORKABLE_LIST_API, workableJob, workableList, workablePostingUrl, workableRoutes } from "./support/workable.js";

const company = { slug: "exampleco" };

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("Workable plugin: declaration", () => {
  it("is registered, unofficial, without credentials, with terms and not for browsers", () => {
    expect(defaultPlugins.map(({ id }) => id)).toContain("workable");
    expect(workablePlugin).toMatchObject({ kind: "board", official: false, cors: false, credentials: [] });
    expect(workablePlugin.terms.url).toMatch(/^https:\/\/www\.workable\.com/);
  });
});

describe("Workable plugin: requests", () => {
  it("asks for the widget board of each company, escaping the slug", () => {
    expect(workablePlugin.requests({ companies: [company, { slug: "Example Co/2" }] })).toEqual([
      { url: WORKABLE_LIST_API, label: "exampleco", context: { company } },
      {
        url: "https://apply.workable.com/api/v1/widget/accounts/Example%20Co%2F2",
        label: "Example Co/2",
        context: { company: { slug: "Example Co/2" } },
      },
    ]);
  });
});

describe("Workable plugin: parse", () => {
  it("turns every job of the board into a job summary", () => {
    const { jobs, dropped } = workablePlugin.parse(workableList(), { company });
    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
        id: "workable:AAAA000001",
        source: "workable",
        company: "ExampleCo Inc",
        title: "Senior Example Engineer",
        department: "Engineering",
        employmentType: "Full-time",
        locations: ["Example City, Example Region, Germany", "Example Town, Austria"],
        workModel: "unknown",
        remote: false,
        postedOn: "2026-11-02",
        url: "https://apply.workable.com/j/AAAA000001",
        board: "exampleco",
      },
      {
        id: "workable:AAAA000002",
        source: "workable",
        company: "ExampleCo Inc",
        title: "Example Support Specialist - Remote",
        department: "Customer Service",
        employmentType: "Contract",
        locations: ["United States"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-08-03",
        url: "https://apply.workable.com/j/AAAA000002",
        board: "exampleco",
      },
      {
        id: "workable:AAAA000003",
        source: "workable",
        company: "ExampleCo Inc",
        title: "Example Analyst",
        locations: ["Example City, Switzerland"],
        workModel: "unknown",
        remote: false,
        url: "https://apply.workable.com/j/AAAA000003",
        board: "exampleco",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = workablePlugin.parse(workableList(), { company: { slug: "exampleco", name: "Example Company" } }).jobs;
    expect(job).toMatchObject({ company: "Example Company" });
  });

  it("falls back to the slug when neither the configuration nor the board names the company", () => {
    const { name: _name, ...unnamed } = workableList();
    expect(workablePlugin.parse(unnamed, { company }).jobs[0]).toMatchObject({ company: "exampleco" });
  });

  it("leaves out the jobs it cannot read, counts them and keeps the rest", () => {
    const list = workableList();
    const { shortcode: _dropped, ...withoutCode } = list.jobs[0];
    const { jobs, dropped } = workablePlugin.parse({ ...list, jobs: [withoutCode, list.jobs[1], "odd", list.jobs[2]] }, { company });
    expect(jobs.map((job) => job.title)).toEqual(["Example Support Specialist - Remote", "Example Analyst"]);
    expect(dropped).toBe(2);
  });

  it("reads an empty board", () => {
    expect(workablePlugin.parse({ name: "ExampleCo Inc", jobs: [] }, { company })).toEqual({ jobs: [], dropped: 0 });
  });

  it.each([
    ["a body that is no object", "maintenance"],
    ["a board without a job list", { name: "ExampleCo Inc" }],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    const error = thrown(() => workablePlugin.parse(body, { company }));
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("Workable plugin: blank fields", () => {
  it("treats empty strings like missing fields", () => {
    const base = workableList().jobs[0];
    const record = { ...base, url: "", shortlink: "https://apply.workable.com/j/AAAA000001", published_on: "", created_at: "2026-08-03", locations: [{ hidden: true, country: null }], country: "Germany" };
    const { jobs } = workablePlugin.parse({ name: "", jobs: [record] }, { company });
    expect(jobs[0]).toMatchObject({ url: "https://apply.workable.com/j/AAAA000001", postedOn: "2026-08-03", company: "exampleco", locations: ["Germany"] });
  });
});

describe("Workable plugin: full text", () => {
  const [job] = workablePlugin.parse(workableList(), { company }).jobs;
  if (!job) throw new Error("fixture has no job");

  it("requests the job's detail", () => {
    expect(workablePlugin.descriptionRequest?.(job, {})).toMatchObject({ url: "https://apply.workable.com/api/v2/accounts/exampleco/jobs/AAAA000001" });
  });

  it("refuses a job without board slug", () => {
    const { board: _board, ...orphan } = job;
    expect(thrown(() => workablePlugin.descriptionRequest?.(orphan, {}))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("joins description and requirements as text and skips the empty benefits", () => {
    expect(workablePlugin.parseDescription?.(workableJob(), job)).toBe(
      "Example text about the role & the team.\n• Example task one.\n• Example task two.\n\nExample requirements:\n• Example requirement one.",
    );
  });

  it("returns undefined for the detail of another job", () => {
    expect(workablePlugin.parseDescription?.({ ...workableJob(), shortcode: "AAAA000002" }, job)).toBeUndefined();
  });

  it("rejects a detail that is no record or has no text", () => {
    expect(thrown(() => workablePlugin.parseDescription?.("maintenance", job))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    const { description: _d, requirements: _r, benefits: _b, ...bare } = workableJob();
    expect(thrown(() => workablePlugin.parseDescription?.(bare, job))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("Workable plugin: posting URLs", () => {
  const transport = fakeTransport(workableRoutes);

  it.each([
    ["with a trailing slash", workablePostingUrl],
    ["without it", "https://apply.workable.com/exampleco/j/AAAA000001"],
    ["with a query", `${workablePostingUrl}?utm=x`],
    ["of the application page", "https://apply.workable.com/exampleco/j/AAAA000001/apply/"],
  ])("resolves a URL %s to the full posting", async (_label, url) => {
    const posting = await resolvePosting(url, { transport });
    expect(posting).toMatchObject({ id: "workable:AAAA000001", title: "Senior Example Engineer" });
    expect(posting.descriptionText).toContain("Example requirement one.");
  });

  it.each([
    ["a short link without the company", "https://apply.workable.com/j/AAAA000001"],
    ["a board URL without a job", "https://apply.workable.com/exampleco/"],
    ["another host", "https://careers.example.org/exampleco/j/AAAA000001"],
    ["a malformed escape", "https://apply.workable.com/%E0%A4%A/j/AAAA000001"],
  ])("rejects %s with UNSUPPORTED_URL", async (_label, url) => {
    expect(await resolvePosting(url, { transport }).catch((e: unknown) => e)).toMatchObject({ code: "UNSUPPORTED_URL" });
  });

  it("loads the full text of a job a run returned", async () => {
    const [job] = workablePlugin.parse(workableList(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(await loadDescription(job, { transport })).toContain("Example task two.");
  });
});

describe("Workable plugin in a run", () => {
  it("reports the jobs of the board and the unreadable count in the source status", async () => {
    const list = workableList();
    const transport = fakeTransport({ ...workableRoutes, [WORKABLE_LIST_API]: JSON.stringify({ ...list, jobs: [...list.jobs, "odd entry"] }) });
    const { jobs, sources } = await runSources([workablePlugin], { workable: { companies: [company] } }, transport);
    expect(jobs).toHaveLength(3);
    expect(sources[0]).toMatchObject({ source: "workable", state: "ok", jobs: 3, dropped: 1 });
  });
});
