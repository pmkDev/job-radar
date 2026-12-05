import { describe, expect, it } from "vitest";
import { JobRadarError } from "@job-radar/core";
import { ashbyPlugin } from "@job-radar/sources/ashby";
import { ashbyBoard } from "./support/ashby.js";

const company = { slug: "ExampleCo" };

describe("Ashby plugin: parse", () => {
  it("turns every listed job of a board into a job summary", () => {
    const { jobs, dropped } = ashbyPlugin.parse(ashbyBoard(), { company });

    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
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
        url: "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111",
        compensation: "€80K – €100K • Offers Equity",
        board: "ExampleCo",
      },
      {
        id: "ashby:22222222-2222-4222-8222-222222222222",
        source: "ashby",
        company: "ExampleCo",
        title: "Example Support Specialist",
        department: "Operations",
        team: "Support",
        employmentType: "PartTime",
        locations: ["Remote - Example Region"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-08-03",
        url: "https://jobs.ashbyhq.com/ExampleCo/22222222-2222-4222-8222-222222222222",
        board: "ExampleCo",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = ashbyPlugin.parse(ashbyBoard(), { company: { slug: "ExampleCo", name: "Example Company" } }).jobs;
    expect(job).toMatchObject({ company: "Example Company", board: "ExampleCo" });
  });

  it("reads an on-site job as on-site and not remote", () => {
    const board = ashbyBoard();
    const [job] = ashbyPlugin.parse({ ...board, jobs: [{ ...board.jobs[2], isListed: true }] }, { company }).jobs;
    expect(job).toMatchObject({ workModel: "on-site", remote: false });
  });

  it("leaves out the jobs it cannot read, counts them and keeps the rest of the board", () => {
    const board = ashbyBoard();
    const { title: _dropped, ...withoutTitle } = board.jobs[0];
    const { jobs, dropped } = ashbyPlugin.parse(
      { ...board, jobs: [withoutTitle, board.jobs[1], "not a job", board.jobs[2]] },
      { company },
    );
    expect(jobs.map((job) => job.title)).toEqual(["Example Support Specialist"]);
    expect(dropped).toBe(2);
  });

  it.each([
    ["a body that is no object", "maintenance"],
    ["a board without a jobs list", { apiVersion: "1" }],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    const error = (() => {
      try {
        return ashbyPlugin.parse(body, { company });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("Ashby plugin: parseDescription", () => {
  it("finds a job's full text in the board listing", () => {
    const [, job] = ashbyPlugin.parse(ashbyBoard(), { company }).jobs;
    if (!job) throw new Error("fixture has no second job");
    expect(ashbyPlugin.parseDescription?.(ashbyBoard(), job)).toBe(
      "Example text without headings. Example text that continues the paragraph.",
    );
  });

  it("returns undefined when the job is no longer on the board", () => {
    const [job] = ashbyPlugin.parse(ashbyBoard(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(ashbyPlugin.parseDescription?.({ apiVersion: "1", jobs: [] }, job)).toBeUndefined();
  });
});
