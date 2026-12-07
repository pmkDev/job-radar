import { describe, expect, it } from "vitest";
import { keyTester } from "../src/key-tester.js";
import { MARKS_STORAGE_KEY } from "../src/marks-store.js";
import { markPosting, NO_MARKS } from "../src/marks.js";
import { loadRadar } from "../src/radar.js";
import { claudeRuntimeOf, detectRuntime } from "../src/runtime.js";
import { fakeCurl, option, options } from "./support/fake-curl.js";
import { fakeClaude, fakeDb, fakeInstalledDesktop, fakeUser } from "./support/fake-artifact.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { jobs } from "./support/job-rows.js";
import { KEY, keyedAggregator } from "./support/keyed-plugin.js";
import { memoryStorage } from "./support/memory-storage.js";

const VIEWER = "viewer-a1";
const marks = markPosting(NO_MARKS, jobs.backend, "interesting", "2026-12-06");
/** An invented source that blocks browser requests, as the Bundesagentur and Himalayas do. */
const closedAggregator = keyedAggregator("closedagg", "Closed Aggregator", { cors: false });

function curlAnswering() {
  return fakeCurl((call) => {
    const authorized = options(call, "header").includes(`X-Api-Key: ${KEY}`);
    return String(option(call, "url")).startsWith("https://closedagg.invalid/jobs?") && authorized ? { status: 200, body: '{"ok":true}' } : { status: 401 };
  });
}

describe("runtime detection", () => {
  it("outside an artifact queries the CORS sources with fetch and keeps marks in the browser", async () => {
    const requested: string[] = [];
    const fetch = async (input: string | URL | Request) => {
      requested.push(String(input));
      return new Response('{"jobs":[]}', { status: 200 });
    };
    const storage = memoryStorage();
    const runtime = await detectRuntime({ claude: undefined, storage, fetch });

    expect(runtime.kind).toBe("local");
    expect(runtime.live?.reach).toBe("browser");
    await runtime.live?.transport({ url: "https://board.example.invalid/acme", method: "GET", headers: {} });
    expect(requested).toEqual(["https://board.example.invalid/acme"]);
    await runtime.markStore.save(marks);
    expect(storage.values.has(MARKS_STORAGE_KEY)).toBe(true);
  });

  it("in the installed desktop app runs every source through curl and keeps marks in the artifact's database", async () => {
    const curl = curlAnswering();
    const db = fakeDb();
    const storage = memoryStorage();
    const claude = fakeClaude({ desktop: fakeInstalledDesktop(curl, "granted"), db, user: fakeUser(VIEWER) });
    const runtime = await detectRuntime({ claude, storage });

    expect(runtime.kind).toBe("artifact-desktop");
    expect(runtime.live?.reach).toBe("any");
    const view = await loadRadar({
      plugins: [fakeBoard("openboard", "Open Board"), closedAggregator],
      companies: [],
      transport: runtime.live?.transport ?? (async () => ({ status: 500, text: "", headers: {}, bytes: 0 })),
      enabled: ({ id }) => id === "closedagg",
      credentials: { closedagg: { main: KEY } },
      reach: runtime.live?.reach ?? "browser",
    });
    expect(view.sources.map(({ source, state }) => [source, state])).toEqual([["openboard", "off"], ["closedagg", "ok"]]);
    expect(view.rows.map(({ title }) => title)).toEqual(["Backend Engineer"]);

    await runtime.markStore.save(marks);
    expect([...db.documents.keys()]).toEqual([`data/users/${VIEWER}/job-radar/marks/1`]);
    expect(storage.values.has(MARKS_STORAGE_KEY)).toBe(false);
  });

  it("in the installed desktop app tests the key of a source that blocks browsers, and the key never reaches the database", async () => {
    const curl = curlAnswering();
    const db = fakeDb();
    const claude = fakeClaude({ desktop: fakeInstalledDesktop(curl, "granted"), db, user: fakeUser(VIEWER) });
    const runtime = await detectRuntime({ claude, storage: memoryStorage() });
    const live = runtime.live;
    if (!live) throw new Error("expected live queries");
    const testKey = keyTester(live.transport, live.reach);

    await expect(testKey(closedAggregator, "main", KEY, {})).resolves.toEqual({ result: "works" });
    await expect(testKey(closedAggregator, "main", "placeholder-wrong", {})).resolves.toMatchObject({ result: "failed" });
    await runtime.markStore.save(marks);
    expect(JSON.stringify([...db.documents])).not.toContain(KEY);
  });

  it("in the browser view of the artifact shows a snapshot and keeps marks in the artifact's database", async () => {
    const db = fakeDb();
    // Outside the installed app the desktop capability holds only `install`.
    const claude = fakeClaude({ desktop: {}, db, user: fakeUser(VIEWER) });
    const runtime = await detectRuntime({ claude, storage: memoryStorage() });

    expect(runtime.kind).toBe("artifact-browser");
    expect(runtime.live).toBeUndefined();
    await runtime.markStore.save(marks);
    expect(db.documents.size).toBe(1);
  });

  it("keeps marks in the browser where the artifact has no database or no viewer id", async () => {
    const storage = memoryStorage();
    const runtime = await detectRuntime({ claude: fakeClaude({ db: fakeDb(), user: fakeUser(null) }), storage });

    expect(runtime.kind).toBe("artifact-browser");
    await runtime.markStore.save(marks);
    expect(storage.values.has(MARKS_STORAGE_KEY)).toBe(true);
  });

  it("in the installed app asks for full access from a click before it queries live", async () => {
    const desktop = fakeInstalledDesktop(curlAnswering(), "prompt", () => "granted");
    const claude = fakeClaude({ desktop, db: fakeDb(), user: fakeUser(VIEWER) });
    const before = await detectRuntime({ claude, storage: memoryStorage() });

    expect(before).toMatchObject({ kind: "artifact-desktop" });
    expect(before.live).toBeUndefined();
    expect(desktop.requested).toBe(0);
    await expect(before.requestLiveAccess?.()).resolves.toBe(true);

    const after = await detectRuntime({ claude, storage: memoryStorage() });
    expect(after.live?.reach).toBe("any");
  });

  it("in the installed app without full access shows a snapshot and does not ask again", async () => {
    const claude = fakeClaude({ desktop: fakeInstalledDesktop(curlAnswering(), "denied"), db: fakeDb(), user: fakeUser(VIEWER) });
    const runtime = await detectRuntime({ claude, storage: memoryStorage() });

    expect(runtime.kind).toBe("artifact-desktop");
    expect(runtime.live).toBeUndefined();
    expect(runtime.requestLiveAccess).toBeUndefined();
  });

  it("treats a capability whose call throws as one this view cannot run", async () => {
    const storage = memoryStorage();
    const claude = {
      use: () => {
        throw new Error("not served here");
      },
    };
    const runtime = await detectRuntime({ claude, storage });

    expect(runtime.kind).toBe("artifact-browser");
    await runtime.markStore.save(marks);
    expect(storage.values.has(MARKS_STORAGE_KEY)).toBe(true);
  });

  it("recognizes the runtime object of an artifact and nothing else", () => {
    const claude = fakeClaude({});
    expect(claudeRuntimeOf(claude)).toBe(claude);
    expect(claudeRuntimeOf(undefined)).toBeUndefined();
    expect(claudeRuntimeOf({ use: "not a function" })).toBeUndefined();
  });
});
