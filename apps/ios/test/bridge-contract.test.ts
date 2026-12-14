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
const jobText = readFileSync(new URL("./fixtures/greenhouse-job.json", import.meta.url), "utf8");
const JOB_API = "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs/1000000001";
const REMOTIVE_API = "https://remotive.com/api/remote-jobs?limit=200";

interface NativeAnswer {
  status: number;
  text: string;
  headers?: Record<string, string>;
}

type Route = NativeAnswer | { failure: string };

type NativeFetch = (request: string, done: (failure: string | null, response?: string) => void) => void;

interface Bridge {
  loadJobs(request: string, nativeFetch: NativeFetch): Promise<string>;
  loadDescription(posting: string, nativeFetch: NativeFetch): Promise<string>;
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
  const nativeFetch: NativeFetch = (request, done) => {
    const parsed = JSON.parse(request) as { url: string };
    sent.push(parsed);
    const route = routes[parsed.url] ?? { status: 404, text: "" };
    if ("failure" in route) done(route.failure);
    else done(null, JSON.stringify({ headers: {}, ...route, bytes: route.text.length }));
  };
  return {
    load: async (request: unknown) => JSON.parse(await bridge.loadJobs(JSON.stringify(request), nativeFetch)) as unknown,
    describe: async (posting: unknown) => JSON.parse(await bridge.loadDescription(JSON.stringify(posting), nativeFetch)) as unknown,
    sent,
  };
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
          locations: ["Example City"],
          workModel: "hybrid",
          remote: false,
          postedOn: "2026-09-01",
          url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000003",
          board: "exampleco",
          changeStamp: "2026-09-15T08:30:00-04:00",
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

  it("never throws out of the native callback: an answer it cannot read fails the source as a network error", async () => {
    const context = createContext({});
    runInContext(code, context);
    const bridge = runInContext("jobRadar", context) as Bridge;
    const thrown: unknown[] = [];
    const nativeFetch: NativeFetch = (_request, done) => {
      try {
        done(null, "not JSON");
      } catch (error) {
        thrown.push(error);
      }
    };

    const result = JSON.parse(await bridge.loadJobs(JSON.stringify(exampleCo), nativeFetch)) as { statuses: { state: string; errors: { code: string }[] }[] };

    expect(thrown).toEqual([]);
    expect(result.statuses).toMatchObject([{ state: "error", errors: [{ code: "INVALID_OPTION" }] }]);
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

describe("iOS bridge: loadDescription", () => {
  /** A posting as `loadJobs` returns it for the first job of the Greenhouse board. */
  async function firstPosting(): Promise<Record<string, unknown>> {
    const { load } = loadBridge({ [BOARD_API]: { status: 200, text: boardText } });
    const { postings } = (await load(exampleCo)) as { postings: Record<string, unknown>[] };
    const [first] = postings;
    if (!first) throw new Error("expected a posting");
    return first;
  }

  it("loads the full text of a posting that loadJobs returned, with the source's own request", async () => {
    const posting = await firstPosting();
    const { describe: describePosting, sent } = loadBridge({ [JOB_API]: { status: 200, text: jobText } });

    const result = await describePosting(posting);

    expect(sent).toEqual([{ url: JOB_API, method: "GET", headers: {} }]);
    expect(result).toEqual({ text: expect.stringContaining("Example text about the role & the team.") as unknown });
    expect((result as { text: string }).text).not.toContain("<");
  });

  it("loads the text of a source that has it in its listing by loading the listing again", async () => {
    const { load } = loadBridge({ [LEVER_API]: { status: 200, text: leverText } });
    const { postings } = (await load({ sources: ["lever"], companies: [{ system: "lever", slug: "exampleco" }] })) as { postings: Record<string, unknown>[] };
    const { describe: describePosting, sent } = loadBridge({ [LEVER_API]: { status: 200, text: leverText } });

    const result = await describePosting(postings[0]);

    expect(sent).toEqual([{ url: LEVER_API, method: "GET", headers: {} }]);
    expect(result).toEqual({ text: expect.stringContaining("Example text about the role.") as unknown });
  });

  it("fails with POSTING_NOT_FOUND when the source no longer has the posting, and with NETWORK when it cannot be reached", async () => {
    const posting = await firstPosting();

    expect(await rejection(loadBridge({}).describe(posting))).toMatchObject({ code: "POSTING_NOT_FOUND" });
    expect(await rejection(loadBridge({ [JOB_API]: { failure: "The Internet connection appears to be offline." } }).describe(posting))).toMatchObject({ code: "NETWORK" });
  });

  it("refuses a posting of an unknown source, of a source that needs a key, or that is not the bridge's shape", async () => {
    const { describe: describePosting } = loadBridge({});
    const posting = { id: "x:1", source: "nowhere", company: "ExampleCo", title: "Example" };

    expect(await rejection(describePosting(posting))).toMatchObject({ code: "UNKNOWN_SOURCE" });
    expect(await rejection(describePosting({ ...posting, source: "adzuna" }))).toMatchObject({ code: "INVALID_CONFIG" });
    expect(await rejection(describePosting({ id: "greenhouse:1", source: "greenhouse" }))).toMatchObject({ code: "INVALID_OPTION" });
    expect(await rejection(describePosting({ ...posting, source: "greenhouse", board: 7 }))).toMatchObject({ code: "INVALID_OPTION" });
  });
});
