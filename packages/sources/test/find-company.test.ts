import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findCompany, type Transport, type TransportRequest } from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

/** The invented boards of the plugin tests, by the request URL each plugin sends for them. */
const ROUTES: Record<string, string> = {
  "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true": fixture("ashby-board.json"),
  "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true": fixture("greenhouse-board.json"),
  "https://api.lever.co/v0/postings/exampleco?mode=json": fixture("lever-board.json"),
  "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=0": fixture("smartrecruiters-list.json"),
  "https://exampleco.jobs.personio.de/xml": fixture("personio-feed.xml"),
  "https://exampleco.recruitee.com/api/offers/": fixture("recruitee-offers.json"),
  "https://apply.workable.com/api/v1/widget/accounts/exampleco": fixture("workable-widget.json"),
};

function transportServing(routes: Record<string, string>): Transport & { requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const text = routes[request.url];
    if (text === undefined) return { status: 404, text: "", headers: {}, bytes: 0 };
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return Object.assign(transport, { requests });
}

describe("findCompany with the default plugins", () => {
  it("finds a company that has boards on every system, with job counts", async () => {
    const transport = transportServing(ROUTES);
    const { boards, failures } = await findCompany("ExampleCo", { plugins: defaultPlugins, transport });
    expect(failures).toEqual([]);
    expect(boards.map(({ system, slug, jobs }) => `${system} ${slug} ${jobs}`).sort()).toEqual([
      "ashby ExampleCo 2", // the fixture board lists two of its three jobs
      "greenhouse exampleco 3",
      "lever exampleco 3",
      "personio exampleco 3",
      "recruitee exampleco 3",
      "smartrecruiters ExampleCo 3",
      "workable exampleco 3",
    ]);
  });

  it("asks aggregators nothing and sends a bounded number of requests for a company name", async () => {
    const transport = transportServing({});
    await findCompany("Example Company GmbH", { plugins: defaultPlugins, transport });
    const hosts = transport.requests.map(({ url }) => new URL(url).hostname);
    expect(hosts.filter((host) => /arbeitnow|arbeitsagentur|jobicy|himalayas/.test(host))).toEqual([]);
    // Two lower-case spellings on seven board systems, the run-together spelling as typed on the five case-sensitive ones, plus the second host Lever and Personio try after a 404.
    expect(transport.requests.length).toBeLessThanOrEqual(7 * 2 + 5 + 2 * 3);
  });

  it.each([
    ["https://jobs.ashbyhq.com/ExampleCo", "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true"],
    ["https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111", "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true"],
    ["https://boards.greenhouse.io/exampleco", "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true"],
    ["https://job-boards.greenhouse.io/exampleco/jobs/1000000001", "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true"],
    ["https://boards.greenhouse.io/embed/job_board?for=exampleco", "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true"],
    ["https://jobs.lever.co/exampleco", "https://api.lever.co/v0/postings/exampleco?mode=json"],
    ["https://jobs.eu.lever.co/exampleco/aaaaaaaa-1111", "https://api.lever.co/v0/postings/exampleco?mode=json"],
    ["https://jobs.smartrecruiters.com/ExampleCo", "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=0"],
    ["https://careers.smartrecruiters.com/ExampleCo", "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=0"],
    ["https://ExampleCo.jobs.personio.de/", "https://exampleco.jobs.personio.de/xml"],
    ["https://exampleco.jobs.personio.de/job/1000001", "https://exampleco.jobs.personio.de/xml"],
    ["https://apply.workable.com/exampleco/", "https://apply.workable.com/api/v1/widget/accounts/exampleco"],
    ["https://apply.workable.com/exampleco/j/AAAA000001/", "https://apply.workable.com/api/v1/widget/accounts/exampleco"],
    ["https://exampleco.recruitee.com/", "https://exampleco.recruitee.com/api/offers/"],
    ["https://exampleco.recruitee.com/o/some-role", "https://exampleco.recruitee.com/api/offers/"],
  ])("resolves the board URL %s with one request", async (url, request) => {
    const transport = transportServing({});
    await findCompany(url, { plugins: defaultPlugins, transport });
    expect(transport.requests[0]?.url).toBe(request);
    expect(new Set(transport.requests.map(({ url: sent }) => new URL(sent).hostname)).size).toBeLessThanOrEqual(2); // Lever's EU fallback
  });

  it.each(["https://www.recruitee.com/", "https://apply.workable.com/j/AAAA000001", "https://example.org/careers", "https://jobs.lever.co/"])("rejects the URL %s", async (url) => {
    await expect(findCompany(url, { plugins: defaultPlugins, transport: transportServing({}) })).rejects.toMatchObject({ code: "UNSUPPORTED_URL" });
  });

  it("declares for every board system that supports finding where to find the slug", () => {
    const boards = defaultPlugins.filter(({ board }) => board);
    expect(boards.map(({ id }) => id).sort()).toEqual(["ashby", "greenhouse", "lever", "personio", "recruitee", "smartrecruiters", "workable"]);
    for (const { board } of boards) expect(board?.slugHint).not.toBe("");
  });
});
