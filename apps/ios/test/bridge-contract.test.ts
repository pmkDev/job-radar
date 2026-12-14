import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { bundleCode } from "./support/bundle.js";

/**
 * The contract of the iOS bridge: the bundle as the app ships it, evaluated in a context with the language built-ins
 * only (as JavaScriptCore has), fed through a fake native `fetch` with recorded source answers.
 */

const boardText = readFileSync(new URL("./fixtures/greenhouse-board.json", import.meta.url), "utf8");
const BOARD_API = "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true";
const leverText = readFileSync(new URL("./fixtures/lever-board.json", import.meta.url), "utf8");
const LEVER_API = "https://api.lever.co/v0/postings/exampleco?mode=json";
const REMOTIVE_API = "https://remotive.com/api/remote-jobs?limit=200";

interface NativeAnswer {
  status: number;
  text: string;
  headers?: Record<string, string>;
}

type Route = NativeAnswer | { failure: string };

interface Bridge {
  loadJobs(request: string, nativeFetch: (request: string, done: (failure: string | null, response?: string) => void) => void): Promise<string>;
}

let code: string;

beforeAll(async () => {
  code = await bundleCode();
});

/** A fresh JavaScriptCore-like context with the bundle loaded, and the requests its native `fetch` got. */
function loadBridge(routes: Readonly<Record<string, Route>>) {
  const context = createContext({});
  runInContext(code, context);
  const bridge = runInContext("jobRadar", context) as Bridge;
  const sent: unknown[] = [];
  const nativeFetch = (request: string, done: (failure: string | null, response?: string) => void) => {
    const parsed = JSON.parse(request) as { url: string };
    sent.push(parsed);
    const route = routes[parsed.url] ?? { status: 404, text: "" };
    if ("failure" in route) done(route.failure);
    else done(null, JSON.stringify({ headers: {}, ...route, bytes: route.text.length }));
  };
  return { load: async (request: unknown) => JSON.parse(await bridge.loadJobs(JSON.stringify(request), nativeFetch)) as unknown, sent };
}

const exampleCo = { sources: ["greenhouse"], companies: [{ system: "greenhouse", slug: "exampleco", name: "ExampleCo" }] };

async function rejection(promise: Promise<unknown>): Promise<{ code?: unknown; message?: unknown }> {
  try {
    await promise;
  } catch (error) {
    return error as { code?: unknown; message?: unknown };
  }
  throw new Error("expected a rejection");
}

describe("iOS bridge: loadJobs", () => {
  it("returns the normalized postings and an ok status for a keyless board", async () => {
    const { load, sent } = loadBridge({ [BOARD_API]: { status: 200, text: boardText } });

    const result = await load(exampleCo);

    expect(sent).toEqual([{ url: BOARD_API, method: "GET", headers: {} }]);
    expect(result).toEqual({
      postings: [
        {
          id: "greenhouse:1000000001",
          source: "greenhouse",
          company: "ExampleCo",
          title: "Senior Example Engineer",
          locations: ["Example City", "Example Town"],
          workModel: "on-site",
          remote: false,
          postedOn: "2026-11-02",
          url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000001",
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
        },
        {
          id: "greenhouse:1000000003",
          source: "greenhouse",
          company: "ExampleCo",
          title: "Example Analyst",
          locations: ["Example City"],
          workModel: "hybrid",
          remote: false,
          postedOn: "2026-09-01",
          url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000003",
        },
      ],
      statuses: [{ source: "greenhouse", label: "Greenhouse", state: "ok", jobs: 3, errors: [] }],
    });
  });

  it("reports a board that does not exist in the source's status, without failing the load", async () => {
    const { load } = loadBridge({});

    const result = (await load(exampleCo)) as { postings: unknown[]; statuses: { state: string; jobs: number; errors: { target: string; code: string }[] }[] };

    expect(result.postings).toEqual([]);
    expect(result.statuses).toMatchObject([{ state: "error", jobs: 0, errors: [{ target: "exampleco", code: "BOARD_NOT_FOUND" }] }]);
  });

  it("reports a native request that could not be sent as a network error of the source", async () => {
    const { load } = loadBridge({ [BOARD_API]: { failure: "The Internet connection appears to be offline." } });

    const result = (await load(exampleCo)) as { statuses: { state: string; errors: { code: string; message: string }[] }[] };

    expect(result.statuses).toMatchObject([{ state: "error", errors: [{ code: "NETWORK" }] }]);
    expect(result.statuses[0]?.errors[0]?.message).toContain("offline");
  });

  it("loads several sources together, and a source that fails does not keep the others from loading", async () => {
    const { load } = loadBridge({
      [BOARD_API]: { status: 200, text: boardText },
      [LEVER_API]: { status: 200, text: leverText },
      [REMOTIVE_API]: { failure: "The request timed out." },
    });

    const result = (await load({
      sources: ["greenhouse", "lever", "remotive"],
      companies: [
        { system: "greenhouse", slug: "exampleco", name: "ExampleCo" },
        { system: "lever", slug: "exampleco", name: "ExampleCo Lever" },
      ],
    })) as { postings: { source: string; company: string }[]; statuses: unknown[] };

    expect(new Set(result.postings.map(({ source, company }) => `${source}/${company}`))).toEqual(new Set(["greenhouse/ExampleCo", "lever/ExampleCo Lever"]));
    expect(result.statuses).toMatchObject([
      { source: "greenhouse", label: "Greenhouse", state: "ok", jobs: 3, errors: [] },
      { source: "lever", label: "Lever", state: "ok", errors: [] },
      { source: "remotive", label: "Remotive", state: "error", jobs: 0, errors: [{ code: "NETWORK" }] },
    ]);
  });

  it("without a list of sources, runs the official keyless sources for the starter companies and says why the others are skipped", async () => {
    const { load, sent } = loadBridge({});

    const result = (await load({})) as { statuses: { source: string; state: string; note?: string }[] };

    const hosts = new Set(sent.map((request) => new URL((request as { url: string }).url).host));
    expect(hosts).toContain("boards-api.greenhouse.io");
    expect(hosts).toContain("remotive.com");
    expect(hosts).not.toContain("www.workable.com");
    expect(sent.map((request) => (request as { url: string }).url)).toContain("https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?pay_transparency=true");
    expect(result.statuses.map(({ source }) => source)).toEqual([
      "ashby",
      "arbeitnow",
      "lever",
      "greenhouse",
      "smartrecruiters",
      "personio",
      "recruitee",
      "ba",
      "jobicy",
      "himalayas",
      "remotive",
      "adzuna",
      "workable",
    ]);
    const skipped = Object.fromEntries(result.statuses.filter(({ state }) => state === "skipped").map(({ source, note }) => [source, note]));
    expect(skipped).toEqual({
      recruitee: "Unofficial source, off by default",
      ba: "Needs an API key, which the app cannot store yet",
      himalayas: "Unofficial source, off by default",
      adzuna: "Needs an API key, which the app cannot store yet",
      workable: "Unofficial source, off by default",
    });
    expect(result.statuses.filter(({ state }) => state !== "skipped").every(({ state }) => state === "error")).toBe(true);
  });

  it("refuses an unknown source and a source that needs a key", async () => {
    const { load } = loadBridge({});

    expect(await rejection(load({ sources: ["nowhere"], companies: [] }))).toMatchObject({ code: "UNKNOWN_SOURCE" });
    expect(await rejection(load({ sources: ["adzuna"], companies: [] }))).toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("refuses a request that is not the bridge's shape", async () => {
    const { load } = loadBridge({});

    expect(await rejection(load({ sources: "greenhouse" }))).toMatchObject({ code: "INVALID_OPTION" });
    expect(await rejection(load({ companies: {} }))).toMatchObject({ code: "INVALID_OPTION" });
    expect(await rejection(load({ sources: ["greenhouse"], companies: [{ system: "greenhouse" }] }))).toMatchObject({ code: "INVALID_OPTION" });
  });
});
