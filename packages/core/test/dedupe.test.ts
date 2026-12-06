import { describe, expect, it } from "vitest";
import { dedupeJobs, jobSummary, type JobFields, type JobSummary } from "@job-radar/core";

const KINDS = { acmeboard: "board", otherboard: "board", feed: "aggregator", feedtwo: "aggregator" } as const;

function job(source: keyof typeof KINDS, nativeId: string, fields: Partial<JobFields> = {}): JobSummary {
  return jobSummary({
    source,
    nativeId,
    company: "Acme Robotics",
    title: "Backend Engineer",
    url: `https://example.test/${source}/${nativeId}`,
    locations: ["Berlin"],
    ...fields,
  });
}

const idsOf = (jobs: readonly JobSummary[]) => jobs.map((entry) => entry.id);

describe("dedupeJobs", () => {
  it("removes the aggregator copy of a board job and keeps the board's, whichever came first", () => {
    const fromFeed = job("feed", "1");
    const fromBoard = job("acmeboard", "9");

    expect(idsOf(dedupeJobs([fromFeed, fromBoard], KINDS))).toEqual(["acmeboard:9"]);
    expect(idsOf(dedupeJobs([fromBoard, fromFeed], KINDS))).toEqual(["acmeboard:9"]);
  });

  it("keeps the first source's job when two boards list the same job", () => {
    const result = dedupeJobs([job("otherboard", "7"), job("acmeboard", "9")], KINDS);
    expect(idsOf(result)).toEqual(["otherboard:7"]);
  });

  it("keeps the first aggregator's job when only aggregators list it", () => {
    const result = dedupeJobs([job("feedtwo", "2"), job("feed", "1")], KINDS);
    expect(idsOf(result)).toEqual(["feedtwo:2"]);
  });

  it("keeps same-named jobs within one source", () => {
    const jobs = [job("acmeboard", "1"), job("acmeboard", "2"), job("feed", "3"), job("feed", "4", { company: "Other Works" })];

    expect(idsOf(dedupeJobs(jobs, KINDS))).toEqual(["acmeboard:1", "acmeboard:2", "feed:4"]);
  });

  it("keeps jobs of the same company and title in different places", () => {
    const result = dedupeJobs([job("acmeboard", "1", { locations: ["Berlin"] }), job("feed", "2", { locations: ["Hamburg"] })], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1", "feed:2"]);
  });

  it("treats a remote aggregator job as a duplicate of a board job with the same company and title", () => {
    const board = job("acmeboard", "1", { locations: ["Berlin"] });
    const remoteFeed = job("feed", "2", { locations: ["Anywhere in EMEA"], workModel: "remote" });

    expect(idsOf(dedupeJobs([remoteFeed, board], KINDS))).toEqual(["acmeboard:1"]);
  });

  it("does not apply the remote rule to an on-site aggregator job in another place", () => {
    const board = job("acmeboard", "1", { locations: ["Berlin"] });
    const feed = job("feed", "2", { locations: ["Hamburg"] });

    expect(idsOf(dedupeJobs([board, feed], KINDS))).toEqual(["acmeboard:1", "feed:2"]);
  });

  it("does not apply the remote rule to a remote board job", () => {
    const first = job("acmeboard", "1", { locations: ["Berlin"] });
    const second = job("otherboard", "2", { locations: ["Remote - Europe"], workModel: "remote" });

    expect(idsOf(dedupeJobs([first, second], KINDS))).toEqual(["acmeboard:1", "otherboard:2"]);
  });

  it.each([
    ["legal forms", { company: "Acme Robotics GmbH" }, { company: "ACME Robotics" }],
    ["a legal form with ampersand", { company: "Acme Robotics GmbH & Co. KG" }, { company: "Acme Robotics" }],
    ["inc and ltd", { company: "Acme Robotics Inc." }, { company: "Acme Robotics Ltd" }],
    ["punctuation in the name", { company: "Acme-Robotics" }, { company: "Acme Robotics" }],
    ["gender suffixes", { title: "Backend Engineer (m/w/d)" }, { title: "Backend Engineer" }],
    ["reordered gender suffixes", { title: "Backend Engineer (w/m/d)" }, { title: "Backend Engineer (all genders)" }],
    ["a gender suffix without brackets", { title: "Backend Engineer m/w/d" }, { title: "Backend Engineer (f/m/x)" }],
    ["inclusive suffixes", { title: "Softwareentwickler*in" }, { title: "Softwareentwickler (m/w/d)" }],
    ["colon and slash suffixes", { title: "Entwickler:in" }, { title: "Entwickler/in" }],
    ["a bracketed suffix", { title: "Entwickler(in)" }, { title: "Entwickler" }],
    ["letters without a decomposition", { locations: ["Łódź"] }, { locations: ["Lodz"] }],
    ["divers in the marker", { title: "Backend Engineer (m/w/divers)" }, { title: "Backend Engineer (m/w/d)" }],
    ["case in titles", { title: "BACKEND ENGINEER" }, { title: "backend engineer" }],
    ["umlauts in titles", { title: "Leiter Qualitätssicherung" }, { title: "Leiter Qualitatssicherung" }],
    ["city aliases", { locations: ["Munich"] }, { locations: ["München"] }],
    ["city aliases without umlaut", { locations: ["Muenchen, Bavaria"] }, { locations: ["Munich, Germany"] }],
    ["Cologne and Köln", { locations: ["Cologne"] }, { locations: ["Köln"] }],
    ["Vienna and Wien", { locations: ["Wien, Austria"] }, { locations: ["Vienna"] }],
    ["Zurich and Zürich", { locations: ["Zürich"] }, { locations: ["Zurich, Switzerland"] }],
    ["a city with district or country", { locations: ["Berlin (Mitte)"] }, { locations: ["Berlin, Germany"] }],
    ["the first of several locations", { locations: ["Berlin", "Hamburg"] }, { locations: ["Berlin"] }],
  ] as const satisfies readonly (readonly [string, Partial<JobFields>, Partial<JobFields>])[])(
    "recognizes the same job across sources despite %s",
    (_label, boardFields, feedFields) => {
      const result = dedupeJobs([job("acmeboard", "1", boardFields), job("feed", "2", feedFields)], KINDS);
      expect(idsOf(result)).toEqual(["acmeboard:1"]);
    },
  );

  it.each([
    ["a different title", { title: "Frontend Engineer" }],
    ["a different company", { company: "Acme Logistics" }],
    ["a different place", { locations: ["Hamburg"] }],
  ] as const satisfies readonly (readonly [string, Partial<JobFields>])[])("keeps jobs that differ by %s", (_label, fields) => {
    const result = dedupeJobs([job("acmeboard", "1"), job("feed", "2", fields)], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1", "feed:2"]);
  });

  it.each([
    ["C++ Developer", "C# Developer"],
    ["C++ Developer", "C Developer"],
    [".NET Developer", "NET Developer"],
  ])("keeps %s and %s apart", (first, second) => {
    const result = dedupeJobs([job("acmeboard", "1", { title: first }), job("feed", "2", { title: second })], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1", "feed:2"]);
  });

  it("still matches the same punctuated title across sources", () => {
    const result = dedupeJobs([job("acmeboard", "1", { title: "C++ Developer (m/w/d)" }), job("feed", "2", { title: "c++ developer" })], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1"]);
  });

  it("does not merge jobs whose company or title is empty after normalizing", () => {
    const nameless = [job("acmeboard", "1", { company: "GmbH" }), job("feed", "2", { company: "AG" })];
    const untitled = [job("acmeboard", "3", { title: "(m/w/d)" }), job("feed", "4", { title: "(w/m/d)" })];

    expect(dedupeJobs(nameless, KINDS)).toHaveLength(2);
    expect(dedupeJobs(untitled, KINDS)).toHaveLength(2);
  });

  it("matches jobs without any location by company and title", () => {
    const result = dedupeJobs([job("acmeboard", "1", { locations: [] }), job("feed", "2", { locations: [] })], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1"]);
  });

  it("drops a later job with the same id and keeps the order of the rest", () => {
    const result = dedupeJobs([job("acmeboard", "1"), job("acmeboard", "1", { title: "Other" }), job("acmeboard", "2", { title: "Third" })], KINDS);
    expect(idsOf(result)).toEqual(["acmeboard:1", "acmeboard:2"]);
  });

  it("treats a source with unknown kind as a board and keeps the input order of the result", () => {
    const unknown = jobSummary({ source: "mystery", nativeId: "1", company: "Acme Robotics", title: "Backend Engineer", url: "https://example.test/m", locations: ["Berlin"] });
    const result = dedupeJobs([job("feed", "2"), unknown, job("acmeboard", "3", { title: "Designer" })], KINDS);
    expect(idsOf(result)).toEqual(["mystery:1", "acmeboard:3"]);
  });
});
