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

  it("refuses an unknown source and a source that needs a key", async () => {
    const { load } = loadBridge({});

    expect(await rejection(load({ sources: ["nowhere"], companies: [] }))).toMatchObject({ code: "UNKNOWN_SOURCE" });
    expect(await rejection(load({ sources: ["adzuna"], companies: [] }))).toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("refuses a request that is not the bridge's shape", async () => {
    const { load } = loadBridge({});

    expect(await rejection(load({ sources: "greenhouse" }))).toMatchObject({ code: "INVALID_OPTION" });
    expect(await rejection(load({ sources: ["greenhouse"], companies: [{ system: "greenhouse" }] }))).toMatchObject({ code: "INVALID_OPTION" });
  });
});
