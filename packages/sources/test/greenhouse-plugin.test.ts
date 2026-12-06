import { describe, expect, it } from "vitest";
import { JobRadarError, runSources } from "@job-radar/core";
import { defaultPlugins, loadDescription, resolvePosting } from "@job-radar/sources";
import { greenhousePlugin } from "@job-radar/sources/greenhouse";
import { fakeTransport } from "./support/ashby.js";
import {
  greenhouseBoard,
  greenhouseJob,
  greenhousePostingUrl,
  greenhouseRoutes,
  GREENHOUSE_BOARD_API,
} from "./support/greenhouse.js";

const company = { slug: "exampleco" };

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("Greenhouse plugin: requests", () => {
  it("asks for the board with pay transparency and without content", () => {
    expect(greenhousePlugin.requests({ companies: [company] })).toEqual([
      { url: GREENHOUSE_BOARD_API, label: "exampleco", context: { company } },
    ]);
  });

  it("is registered", () => {
    expect(defaultPlugins.map(({ id }) => id)).toContain("greenhouse");
  });
});

describe("Greenhouse plugin: parse", () => {
  it("turns every job of a board into a job summary", () => {
    const { jobs, dropped } = greenhousePlugin.parse(greenhouseBoard(), { company });

    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
        id: "greenhouse:1000000001",
        source: "greenhouse",
        company: "ExampleCo",
        title: "Senior Example Engineer",
        department: "Engineering",
        employmentType: "Full-time",
        locations: ["Example City", "Example Town"],
        workModel: "on-site",
        remote: false,
        postedOn: "2026-11-02",
        url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000001",
        compensation: "80,000 – 100,000 EUR",
        board: "exampleco",
        changeStamp: "2026-11-20T10:15:30-05:00",
      },
      {
        id: "greenhouse:1000000002",
        source: "greenhouse",
        company: "ExampleCo",
        title: "Example Support Specialist",
        locations: ["Remote, Example Country", "Remote, Example Region"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-08-03",
        url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000002",
        board: "exampleco",
        changeStamp: "2026-10-01T09:00:00-04:00",
      },
      {
        id: "greenhouse:1000000003",
        source: "greenhouse",
        company: "ExampleCo",
        title: "Example Analyst",
        department: "Finance",
        locations: ["Example City"],
        workModel: "hybrid",
        remote: false,
        postedOn: "2026-09-01",
        url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000003",
        board: "exampleco",
        changeStamp: "2026-09-15T08:30:00-04:00",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = greenhousePlugin.parse(greenhouseBoard(), { company: { slug: "exampleco", name: "Example Company" } }).jobs;
    expect(job).toMatchObject({ company: "Example Company", board: "exampleco" });
  });

  it("prefers the Location Type metadata over the words of the location", () => {
    const board = greenhouseBoard();
    const entry = { ...board.jobs[0], location: { name: "Remote, Example Country" } };
    const [job] = greenhousePlugin.parse({ jobs: [entry] }, { company }).jobs;
    expect(job).toMatchObject({ workModel: "on-site", remote: false });
  });

  it("reads the next metadata entry when the first has no value, and keeps cents and every pay band", () => {
    const entry = {
      ...greenhouseBoard().jobs[2],
      first_published: null,
      metadata: [
        { name: "Workplace Type", value: "" },
        { name: "Location Type", value: ["Remote"] },
      ],
      pay_input_ranges: [
        { min_cents: 4550, max_cents: 6075, currency_type: "USD" },
        { min_cents: 5000000, max_cents: 7000000, currency_type: "GBP" },
      ],
    };
    const [job] = greenhousePlugin.parse({ jobs: [entry] }, { company }).jobs;
    expect(job).toMatchObject({ workModel: "remote", compensation: "45.5 – 60.75 USD; 50,000 – 70,000 GBP" });
    expect(job).not.toHaveProperty("postedOn");
  });

  it("leaves out the jobs it cannot read, counts them and keeps the rest of the board", () => {
    const board = greenhouseBoard();
    const { title: _dropped, ...withoutTitle } = board.jobs[0];
    const { jobs, dropped } = greenhousePlugin.parse(
      { jobs: [withoutTitle, board.jobs[1], "not a job", board.jobs[2]] },
      { company },
    );
    expect(jobs.map((job) => job.title)).toEqual(["Example Support Specialist", "Example Analyst"]);
    expect(dropped).toBe(2);
  });

  it.each([
    ["a body that is no object", "maintenance"],
    ["a board without a jobs list", { meta: { total: 0 } }],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    const error = thrown(() => greenhousePlugin.parse(body, { company }));
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("Greenhouse plugin: full text", () => {
  const [job] = greenhousePlugin.parse(greenhouseBoard(), { company }).jobs;
  if (!job) throw new Error("fixture has no job");

  it("requests the job's detail", () => {
    expect(greenhousePlugin.descriptionRequest?.(job, {})).toMatchObject({
      url: "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs/1000000001",
    });
  });

  it("turns the escaped HTML content into text", () => {
    expect(greenhousePlugin.parseDescription?.(greenhouseJob(), job)).toBe(
      "About the role\n\nExample text about the role & the team.\n\nRequirements\n\n- Example requirement one.\n- Example requirement two.",
    );
  });

  it("returns undefined for the detail of another job", () => {
    expect(greenhousePlugin.parseDescription?.({ ...greenhouseJob(), id: 1000000002 }, job)).toBeUndefined();
  });

  it("rejects a detail without content", () => {
    const { content: _content, ...withoutContent } = greenhouseJob();
    expect(thrown(() => greenhousePlugin.parseDescription?.(withoutContent, job))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("Greenhouse plugin: posting URLs", () => {
  const transport = fakeTransport(greenhouseRoutes);

  it.each([
    ["job-boards host", greenhousePostingUrl],
    ["boards host", "https://boards.greenhouse.io/exampleco/jobs/1000000001?gh_src=x"],
    ["embed form", "https://boards.greenhouse.io/embed/job_app?for=exampleco&token=1000000001"],
  ])("resolves a %s URL to the full posting", async (_label, url) => {
    const posting = await resolvePosting(url, { transport });
    expect(posting).toMatchObject({
      id: "greenhouse:1000000001",
      title: "Senior Example Engineer",
      compensation: "80,000 – 100,000 EUR",
    });
    expect(posting.descriptionText).toContain("Example requirement two.");
  });

  it.each([
    ["a board URL without a job", "https://job-boards.greenhouse.io/exampleco"],
    ["an embed URL without a token", "https://boards.greenhouse.io/embed/job_app?for=exampleco"],
    ["an EU host the plugin does not serve", "https://job-boards.eu.greenhouse.io/exampleco/jobs/1000000001"],
    ["a malformed escape", "https://boards.greenhouse.io/%E0%A4%A/jobs/1"],
  ])("rejects %s with UNSUPPORTED_URL", async (_label, url) => {
    expect(await resolvePosting(url, { transport }).catch((e: unknown) => e)).toMatchObject({ code: "UNSUPPORTED_URL" });
  });

  it("loads the full text of a job a run returned", async () => {
    const [job] = greenhousePlugin.parse(greenhouseBoard(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(await loadDescription(job, { transport })).toContain("Example text about the role & the team.");
  });
});

describe("Greenhouse plugin in a run", () => {
  it("reports the board's jobs and the unreadable count in the source status", async () => {
    const board = greenhouseBoard();
    const transport = fakeTransport({ [GREENHOUSE_BOARD_API]: JSON.stringify({ jobs: [...board.jobs, "odd entry"] }) });
    const { jobs, sources } = await runSources([greenhousePlugin], { greenhouse: { companies: [company] } }, transport);
    expect(jobs).toHaveLength(3);
    expect(sources[0]).toMatchObject({ source: "greenhouse", state: "ok", jobs: 3, dropped: 1 });
  });
});
