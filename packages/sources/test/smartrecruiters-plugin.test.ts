import { describe, expect, it } from "vitest";
import { findRegion, JobRadarError, runSources, type RegionDefinition, type SourceRequest, type Transport } from "@job-radar/core";
import { defaultPlugins, loadDescription, resolvePosting } from "@job-radar/sources";
import { smartrecruitersPlugin } from "@job-radar/sources/smartrecruiters";
import { fakeTransport } from "./support/ashby.js";
import {
  smartrecruitersList,
  smartrecruitersPosting,
  smartrecruitersPostingUrl,
  smartrecruitersRoutes,
  SMARTRECRUITERS_LIST_API,
} from "./support/smartrecruiters.js";

const company = { slug: "ExampleCo" };
const region = (id: string) => findRegion(id) as RegionDefinition;

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("SmartRecruiters plugin: requests", () => {
  it("asks for the whole board, 100 postings per page, without a region", () => {
    expect(smartrecruitersPlugin.requests({ companies: [company] })).toEqual([
      { url: SMARTRECRUITERS_LIST_API(), label: "ExampleCo", context: { company } },
    ]);
  });

  it("asks for Germany, Austria and Switzerland for the region DACH", () => {
    expect(smartrecruitersPlugin.requests({ companies: [company], region: region("dach") })).toEqual([
      { url: SMARTRECRUITERS_LIST_API("de"), label: "ExampleCo de", context: { company } },
      { url: SMARTRECRUITERS_LIST_API("at"), label: "ExampleCo at", context: { company } },
      { url: SMARTRECRUITERS_LIST_API("ch"), label: "ExampleCo ch", context: { company } },
    ]);
  });

  it.each([
    ["germany", [SMARTRECRUITERS_LIST_API("de")]],
    ["us", [SMARTRECRUITERS_LIST_API("us")]],
    ["europe", [SMARTRECRUITERS_LIST_API()]],
    ["dach-or-remote", [SMARTRECRUITERS_LIST_API()]],
    ["remote-worldwide", [SMARTRECRUITERS_LIST_API()]],
  ])("asks for the countries of the region %s, or the whole board where the region is wider", (id, urls) => {
    expect(smartrecruitersPlugin.requests({ companies: [company], region: region(id) }).map(({ url }) => url)).toEqual(urls);
  });

  it.each(["constructor", "dach"])("asks for the whole board for a region of the user's own, also under the id %s", (id) => {
    const own: RegionDefinition = { id, label: "Own", places: ["Austin"] };
    expect(smartrecruitersPlugin.requests({ companies: [company], region: own }).map(({ url }) => url)).toEqual([SMARTRECRUITERS_LIST_API()]);
  });

  it("keeps the case of the company id and escapes it", () => {
    const [first] = smartrecruitersPlugin.requests({ companies: [{ slug: "Example Co/2" }], region: region("germany") });
    expect(first?.url).toBe("https://api.smartrecruiters.com/v1/companies/Example%20Co%2F2/postings?limit=100&offset=0&country=de");
  });

  it("is registered, needs no credential and allows browsers", () => {
    expect(defaultPlugins.map(({ id }) => id)).toContain("smartrecruiters");
    expect(smartrecruitersPlugin.credentials).toEqual([]);
    expect(smartrecruitersPlugin.cors).not.toBe(false);
  });
});

describe("SmartRecruiters plugin: parse", () => {
  it("turns every posting of a page into a job summary", () => {
    const { jobs, dropped } = smartrecruitersPlugin.parse(smartrecruitersList(), { company });

    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
        id: "smartrecruiters:700000000000001",
        source: "smartrecruiters",
        company: "ExampleCo Inc",
        title: "Senior Example Engineer",
        department: "Engineering",
        team: "Information Technology",
        employmentType: "Full-time",
        locations: ["Example City, Example Region, Germany"],
        workModel: "hybrid",
        remote: false,
        postedOn: "2026-11-02",
        url: "https://jobs.smartrecruiters.com/ExampleCo/700000000000001",
        board: "ExampleCo",
      },
      {
        id: "smartrecruiters:700000000000002",
        source: "smartrecruiters",
        company: "ExampleCo Inc",
        title: "Example Support Specialist",
        team: "Customer Service",
        employmentType: "Contract",
        locations: ["Example Town, Austria"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-08-03",
        url: "https://jobs.smartrecruiters.com/ExampleCo/700000000000002",
        board: "ExampleCo",
      },
      {
        id: "smartrecruiters:700000000000003",
        source: "smartrecruiters",
        company: "ExampleCo Inc",
        title: "Example Analyst",
        department: "Finance",
        locations: ["Example City, Switzerland"],
        workModel: "unknown",
        remote: false,
        postedOn: "2026-09-01",
        url: "https://jobs.smartrecruiters.com/ExampleCo/700000000000003",
        board: "ExampleCo",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = smartrecruitersPlugin.parse(smartrecruitersList(), { company: { slug: "ExampleCo", name: "Example Company" } }).jobs;
    expect(job).toMatchObject({ company: "Example Company", board: "ExampleCo" });
  });

  it("leaves the work model unknown when the flags say nothing, also when both are false", () => {
    const [job] = smartrecruitersPlugin.parse(smartrecruitersList(), { company }).jobs.slice(2);
    expect(job).toMatchObject({ workModel: "unknown", remote: false });
  });

  it("builds the location from city and country name when fullLocation is missing or empty", () => {
    const base = smartrecruitersList().content[0];
    const jobs = [{ city: "Example City", country: "ch" }, { city: "Example City", country: "ch", fullLocation: "" }].map(
      (location) => smartrecruitersPlugin.parse({ content: [{ ...base, location }] }, { company }).jobs[0],
    );
    expect(jobs.map((job) => job?.locations)).toEqual([["Example City, Switzerland"], ["Example City, Switzerland"]]);
  });

  it("does not turn an entity-shaped word of the text into a built-in property", () => {
    const [job] = smartrecruitersPlugin.parse(smartrecruitersList(), { company }).jobs;
    const posting = { ...smartrecruitersPosting(), jobAd: { sections: { a: { title: "A", text: "<p>x &constructor; y</p>" } } } };
    expect(job && smartrecruitersPlugin.parseDescription?.(posting, job)).toBe("A\n\nx &constructor; y");
  });

  it("leaves out the postings it cannot read, counts them and keeps the rest of the page", () => {
    const page = smartrecruitersList();
    const { name: _dropped, ...withoutName } = page.content[0];
    const { jobs, dropped } = smartrecruitersPlugin.parse(
      { ...page, content: [withoutName, page.content[1], "not a posting", page.content[2]] },
      { company },
    );
    expect(jobs.map((job) => job.title)).toEqual(["Example Support Specialist", "Example Analyst"]);
    expect(dropped).toBe(2);
  });

  it("reads an empty page", () => {
    expect(smartrecruitersPlugin.parse({ offset: 0, limit: 100, totalFound: 0, content: [] }, { company })).toEqual({ jobs: [], dropped: 0 });
  });

  it.each([
    ["a body that is no object", "maintenance"],
    ["a page without a content list", { totalFound: 0 }],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    const error = thrown(() => smartrecruitersPlugin.parse(body, { company }));
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("SmartRecruiters plugin: pagination", () => {
  const [first] = smartrecruitersPlugin.requests({ companies: [company], region: region("dach") });
  if (!first) throw new Error("no request");
  const page = (offset: number, count: number, totalFound: number) => ({
    offset,
    limit: 100,
    totalFound,
    content: Array.from({ length: count }, () => ({})),
  });

  it("asks for the next offset of the same country while postings remain", () => {
    const next = smartrecruitersPlugin.next?.(page(0, 100, 230), first, 1);
    expect(next).toMatchObject({
      url: "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=100&country=de",
      label: "ExampleCo de",
      context: { company },
    });
    const third = smartrecruitersPlugin.next?.(page(100, 100, 230), next as SourceRequest, 2);
    expect(third?.url).toContain("offset=200&country=de");
  });

  it("stops at the last page", () => {
    const third = { ...first, url: "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=200&country=de" };
    expect(smartrecruitersPlugin.next?.(page(200, 30, 230), third, 3)).toBeUndefined();
    expect(smartrecruitersPlugin.next?.(page(0, 3, 3), first, 1)).toBeUndefined();
  });

  it("stops when a page is empty although the total says more", () => {
    expect(smartrecruitersPlugin.next?.(page(100, 0, 230), first, 2)).toBeUndefined();
  });

  it("takes the offset from its own request when the page leaves it out", () => {
    const second = { ...first, url: "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=100&country=de" };
    const { offset: _offset, ...withoutOffset } = page(100, 100, 250);
    expect(smartrecruitersPlugin.next?.(withoutOffset, second, 2)?.url).toContain("offset=200&country=de");
  });

  it("rejects a page without a content list with UNEXPECTED_RESPONSE", () => {
    expect(thrown(() => smartrecruitersPlugin.next?.({ totalFound: 5 }, first, 1))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("SmartRecruiters plugin: full text", () => {
  const [job] = smartrecruitersPlugin.parse(smartrecruitersList(), { company }).jobs;
  if (!job) throw new Error("fixture has no job");

  it("requests the posting's detail", () => {
    expect(smartrecruitersPlugin.descriptionRequest?.(job, {})).toMatchObject({
      url: "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings/700000000000001",
    });
  });

  it("joins the sections with their titles and turns the HTML into text, skipping empty sections", () => {
    expect(smartrecruitersPlugin.parseDescription?.(smartrecruitersPosting(), job)).toBe(
      [
        "Company Description\n\nExample text about the company & its team.",
        "Job Description\n\nExample text about the role.\n\n- Example task one.\n- Example task two.",
        "Qualifications\n\n- Example requirement one.\n- Example requirement two.",
      ].join("\n\n"),
    );
  });

  it("returns undefined for the detail of another posting", () => {
    expect(smartrecruitersPlugin.parseDescription?.({ ...smartrecruitersPosting(), id: "700000000000002" }, job)).toBeUndefined();
  });

  it("rejects a detail without sections", () => {
    const { jobAd: _jobAd, ...withoutAd } = smartrecruitersPosting();
    expect(thrown(() => smartrecruitersPlugin.parseDescription?.(withoutAd, job))).toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("SmartRecruiters plugin: posting URLs", () => {
  const transport = fakeTransport(smartrecruitersRoutes);

  it.each([
    ["with a title slug", smartrecruitersPostingUrl],
    ["without a title slug", "https://jobs.smartrecruiters.com/ExampleCo/700000000000001"],
    ["with a query", `${smartrecruitersPostingUrl}?trid=abc`],
  ])("resolves a URL %s to the full posting", async (_label, url) => {
    const posting = await resolvePosting(url, { transport });
    expect(posting).toMatchObject({ id: "smartrecruiters:700000000000001", title: "Senior Example Engineer" });
    expect(posting.descriptionText).toContain("Example requirement two.");
  });

  it.each([
    ["a board URL without a posting", "https://jobs.smartrecruiters.com/ExampleCo"],
    ["a path with more segments", "https://jobs.smartrecruiters.com/oneclick-ui/company/ExampleCo/publication/700000000000001"],
    ["a page that is no posting", "https://jobs.smartrecruiters.com/ExampleCo/about"],
    ["another host", "https://careers.example.org/ExampleCo/700000000000001"],
    ["a malformed escape", "https://jobs.smartrecruiters.com/%E0%A4%A/700000000000001"],
  ])("rejects %s with UNSUPPORTED_URL", async (_label, url) => {
    expect(await resolvePosting(url, { transport }).catch((e: unknown) => e)).toMatchObject({ code: "UNSUPPORTED_URL" });
  });

  it("loads the full text of a job a run returned", async () => {
    const [job] = smartrecruitersPlugin.parse(smartrecruitersList(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(await loadDescription(job, { transport })).toContain("Example text about the company & its team.");
  });
});

describe("SmartRecruiters plugin in a run", () => {
  it("reports the jobs of the board and the unreadable count in the source status", async () => {
    const page = smartrecruitersList();
    const transport = fakeTransport({
      ...smartrecruitersRoutes,
      [SMARTRECRUITERS_LIST_API()]: JSON.stringify({ ...page, totalFound: 4, content: [...page.content, "odd entry"] }),
    });
    const { jobs, sources } = await runSources([smartrecruitersPlugin], { smartrecruiters: { companies: [company] } }, transport);
    expect(jobs).toHaveLength(3);
    expect(sources[0]).toMatchObject({ source: "smartrecruiters", state: "ok", jobs: 3, dropped: 1 });
  });

  it("asks for each country of the run's region", async () => {
    const transport = fakeTransport(smartrecruitersRoutes);
    await runSources([smartrecruitersPlugin], { smartrecruiters: { companies: [company] } }, transport, { region: region("dach") });
    expect(transport.requests.map(({ url }) => new URL(url).searchParams.get("country"))).toEqual(["de", "at", "ch"]);
  });

  it("reads at most 10 pages per board by default, and the configured number", async () => {
    const page = smartrecruitersList();
    const endless: Transport = async (request) => {
      const offset = Number(new URL(request.url).searchParams.get("offset"));
      const text = JSON.stringify({ ...page, offset, totalFound: 99_999 });
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const byDefault = await runSources([smartrecruitersPlugin], { smartrecruiters: { companies: [company] } }, endless);
    expect(byDefault.sources[0]).toMatchObject({ requests: 10, note: "Stopped after 10 pages for ExampleCo" });
    const configured = await runSources(
      [smartrecruitersPlugin],
      { smartrecruiters: { companies: [company], settings: { maxPages: 3 } } },
      endless,
    );
    expect(configured.sources[0]).toMatchObject({ requests: 3 });
  });

  it("follows the pages of the board until the total is reached", async () => {
    const page = smartrecruitersList();
    const second = { ...page, offset: 3, totalFound: 4, content: [{ ...page.content[0], id: "700000000000004" }] };
    const transport = fakeTransport({
      ...smartrecruitersRoutes,
      [SMARTRECRUITERS_LIST_API()]: JSON.stringify({ ...page, totalFound: 4 }),
      "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=3": JSON.stringify(second),
    });
    const { jobs } = await runSources([smartrecruitersPlugin], { smartrecruiters: { companies: [company] } }, transport);
    expect(jobs.map(({ id }) => id)).toEqual([
      "smartrecruiters:700000000000001",
      "smartrecruiters:700000000000002",
      "smartrecruiters:700000000000003",
      "smartrecruiters:700000000000004",
    ]);
  });
});
