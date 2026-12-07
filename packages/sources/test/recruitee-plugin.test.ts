import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JobRadarError, runSources } from "@job-radar/core";
import { defaultPlugins, loadDescription } from "@job-radar/sources";
import { recruiteePlugin } from "@job-radar/sources/recruitee";
import { fakeTransport } from "./support/ashby.js";

const text = readFileSync(new URL("./fixtures/recruitee-offers.json", import.meta.url), "utf8");
const offers = () => JSON.parse(text) as { offers: Record<string, unknown>[] };
const company = { slug: "exampleco" };
const API = "https://exampleco.recruitee.com/api/offers/";

describe("Recruitee plugin: requests", () => {
  it("asks each company's own subdomain, with the slug escaped", () => {
    expect(recruiteePlugin.requests({ companies: [company, { slug: "a/b" }] })).toEqual([
      { url: API, label: "exampleco", context: { company } },
      { url: "https://a%2Fb.recruitee.com/api/offers/", label: "a/b", context: { company: { slug: "a/b" } } },
    ]);
  });

  it.each(["example.co", "example_co", "a.b_c"])("rejects the slug %s with INVALID_CONFIG", (slug) => {
    expect(() => recruiteePlugin.requests({ companies: [{ slug }] })).toThrow(
      expect.objectContaining({ code: "INVALID_CONFIG" }) as JobRadarError,
    );
  });

  it("is off by default, because Recruitee requires an employer's token from 10 February 2027, and stays selectable", () => {
    expect(recruiteePlugin.official).toBe(false);
    expect(defaultPlugins.filter(({ official }) => official).map(({ id }) => id)).not.toContain("recruitee");
    expect(defaultPlugins.map(({ id }) => id)).toContain("recruitee");
  });

  it("is registered, needs no credential and allows browsers", () => {
    expect(defaultPlugins.map(({ id }) => id)).toContain("recruitee");
    expect(recruiteePlugin.credentials).toEqual([]);
    expect(recruiteePlugin.cors).not.toBe(false);
    expect(recruiteePlugin.descriptionRequest).toBeUndefined();
  });
});

describe("Recruitee plugin: parse", () => {
  it("turns every offer into a job summary", () => {
    const { jobs, dropped } = recruiteePlugin.parse(offers(), { company });
    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
        id: "recruitee:1000001",
        source: "recruitee",
        company: "ExampleCo Inc",
        title: "Senior Example Engineer",
        department: "Engineering",
        employmentType: "fulltime_permanent",
        locations: ["Example City, Germany"],
        workModel: "hybrid",
        remote: false,
        postedOn: "2026-10-02",
        url: "https://exampleco.recruitee.com/o/senior-example-engineer",
        compensation: "EUR 60000–73000 per year",
        board: "exampleco",
        changeStamp: "2026-10-20 11:15:00 UTC",
      },
      {
        id: "recruitee:1000002",
        source: "recruitee",
        company: "ExampleCo Inc",
        title: "Example Support Specialist",
        department: "Operations",
        employmentType: "parttime_permanent",
        locations: ["Homeoffice"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-08-03",
        url: "https://exampleco.recruitee.com/o/example-support-specialist",
        board: "exampleco",
        changeStamp: "2026-09-01 10:00:00 UTC",
      },
      {
        id: "recruitee:1000003",
        source: "recruitee",
        company: "ExampleCo Inc",
        title: "Example Site Technician",
        employmentType: "fulltime_permanent",
        locations: ["Example Town, Austria", "Example Village"],
        workModel: "on-site",
        remote: false,
        postedOn: "2026-10-01",
        url: "https://exampleco.recruitee.com/o/example-site-technician",
        board: "exampleco",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = recruiteePlugin.parse(offers(), { company: { slug: "exampleco", name: "Example Company" } }).jobs;
    expect(job?.company).toBe("Example Company");
  });

  it("leaves out offers it cannot read, counts them and keeps the rest", () => {
    const [first, second, third] = offers().offers;
    const { title: _title, ...withoutTitle } = first ?? {};
    const { jobs, dropped } = recruiteePlugin.parse({ offers: [withoutTitle, second, "no offer", third] }, { company });
    expect(jobs.map(({ title }) => title)).toEqual(["Example Support Specialist", "Example Site Technician"]);
    expect(dropped).toBe(2);
  });

  it("treats a pay band of 0 as missing", () => {
    const [first] = offers().offers;
    const withSalary = (salary: unknown) =>
      recruiteePlugin.parse({ offers: [{ ...first, salary }] }, { company }).jobs[0]?.compensation;
    expect(withSalary({ min: "0", max: "0", period: "year", currency: "EUR" })).toBeUndefined();
    expect(withSalary({ min: 0, max: 0, currency: "EUR" })).toBeUndefined();
    expect(withSalary({ min: "0", max: "73000", period: "year", currency: "EUR" })).toBe("EUR 73000 per year");
  });

  it("accepts a board without offers", () => {
    expect(recruiteePlugin.parse({ offers: [] }, { company })).toEqual({ jobs: [], dropped: 0 });
  });

  it.each([
    ["no offers list", { error: "not found" }],
    ["a list as body", []],
    ["a text body", "maintenance"],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    expect(() => recruiteePlugin.parse(body, { company })).toThrow(
      expect.objectContaining({ code: "UNEXPECTED_RESPONSE" }) as JobRadarError,
    );
  });
});

describe("Recruitee plugin: parseDescription", () => {
  it("joins description and requirements as text", () => {
    const [job] = recruiteePlugin.parse(offers(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(recruiteePlugin.parseDescription?.(offers(), job)).toBe(
      "Example text about the role.\n\n• Example requirement one.\n• Example & requirement two.",
    );
  });

  it("returns the description alone when there are no requirements", () => {
    const [, , job] = recruiteePlugin.parse(offers(), { company }).jobs;
    if (!job) throw new Error("fixture has no third job");
    expect(recruiteePlugin.parseDescription?.(offers(), job)).toBe("Only a description.");
  });

  it("returns undefined for a job that is not in the response", () => {
    const [job] = recruiteePlugin.parse(offers(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(recruiteePlugin.parseDescription?.({ offers: [] }, job)).toBeUndefined();
  });

  it("returns the requirements of an offer whose description is null", () => {
    const [first] = offers().offers;
    const [job] = recruiteePlugin.parse({ offers: [first] }, { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(recruiteePlugin.parseDescription?.({ offers: [{ ...first, description: null }] }, job)).toBe(
      "• Example requirement one.\n• Example & requirement two.",
    );
  });

  it("returns no description for an offer with neither description nor requirements", () => {
    const [first] = offers().offers;
    const [job] = recruiteePlugin.parse({ offers: [first] }, { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(recruiteePlugin.parseDescription?.({ offers: [{ ...first, description: null, requirements: null }] }, job)).toBeUndefined();
  });

  it("finds every job of one response body", () => {
    const body = offers();
    const { jobs } = recruiteePlugin.parse(body, { company });
    expect(jobs.map((job) => recruiteePlugin.parseDescription?.(body, job))).toEqual([
      "Example text about the role.\n\n• Example requirement one.\n• Example & requirement two.",
      expect.any(String),
      "Only a description.",
    ]);
  });
});

describe("Recruitee through the runner", () => {
  it("lists a board and loads a full text from the same listing without a second request", async () => {
    const transport = fakeTransport({ [API]: text });
    const radar = await runSources([recruiteePlugin], { recruitee: { companies: [company] } }, transport);
    expect(radar.sources[0]).toMatchObject({ source: "recruitee", state: "ok", jobs: 3 });
    const job = radar.jobs[0];
    if (!job) throw new Error("no job");
    expect(await loadDescription(job, { transport })).toContain("Example text about the role.");
    expect(transport.requests.map(({ url }) => url)).toEqual([API, API]);
  });

  it("sends no cache validators on the second run, because the board offers none", async () => {
    const transport = fakeTransport({ [API]: text });
    await runSources([recruiteePlugin], { recruitee: { companies: [company] } }, transport);
    await runSources([recruiteePlugin], { recruitee: { companies: [company] } }, transport);
    expect(transport.requests.every((request) => request.validators === undefined)).toBe(true);
  });
});

describe("Recruitee plugin: a token requirement (HTTP 401)", () => {
  const refuse = async () => ({ status: 401, text: "", headers: {}, bytes: 0 });

  it("fails with one clear, non-retried error for the source and sends no secret", async () => {
    const requested: string[] = [];
    const transport = async (request: { url: string }) => {
      requested.push(request.url);
      return refuse();
    };
    const result = await runSources([recruiteePlugin], { recruitee: { companies: [company, { slug: "otherco" }] } }, transport);

    expect(requested.sort()).toEqual(["https://exampleco.recruitee.com/api/offers/", "https://otherco.recruitee.com/api/offers/"]);
    expect(result.jobs).toEqual([]);
    expect(result.sources[0]).toMatchObject({ source: "recruitee", state: "error", jobs: 0, requests: 2 });
    expect(result.sources[0]?.errors).toEqual([
      { target: "recruitee", code: "UNAUTHORIZED", message: "Recruitee answered with HTTP 401: it requires a token or key that is missing or not accepted" },
    ]);
  });
});
