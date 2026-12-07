import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryCacheStore, type CacheStore, type Transport, type TransportRequest } from "@job-radar/core";
import { starterCompanies } from "@job-radar/sources";
import { runCli } from "../src/cli.js";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-05T10:00:00.000Z");
const smartrecruitersList = readFileSync(new URL("./fixtures/smartrecruiters-list.json", import.meta.url), "utf8");
const leverBoard = readFileSync(new URL("./fixtures/lever-board.json", import.meta.url), "utf8");
const recruiteeOffers = readFileSync(new URL("./fixtures/recruitee-offers.json", import.meta.url), "utf8");
const personioFeed = readFileSync(new URL("./fixtures/personio-feed.xml", import.meta.url), "utf8");
const BOARD_BYTES = 2048;
const board: { jobs: Record<string, unknown>[] } = JSON.parse(
  readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8"),
);
const arbeitnowPage = readFileSync(new URL("./fixtures/arbeitnow-page.json", import.meta.url), "utf8");
const jobicyFeed = readFileSync(new URL("./fixtures/jobicy-feed.json", import.meta.url), "utf8");
const adzunaSearch = readFileSync(new URL("./fixtures/adzuna-search.json", import.meta.url), "utf8");
const remotiveJobs = readFileSync(new URL("./fixtures/remotive-jobs.json", import.meta.url), "utf8");
const baSearch = readFileSync(new URL("./fixtures/ba-search.json", import.meta.url), "utf8");
/** Obviously not a real key. */
const BA_KEY = "placeholder-key";
const starterSlugs = starterCompanies.filter(({ system }) => system === "ashby").map(({ slug }) => slug);

/** The fixture board with ids and URLs made unique per company, so that boards do not collapse into one. */
function boardOf(slug: string): string {
  const jobs = board.jobs.map((job) => ({
    ...job,
    id: `${slug}-${String(job["id"])}`,
    jobUrl: `https://jobs.ashbyhq.com/${slug}/${slug}-${String(job["id"])}`,
  }));
  return JSON.stringify({ ...board, jobs });
}

interface FakeBoards {
  transport: Transport;
  requested: string[];
  /** The Bundesagentur requests: URL and the key header. */
  baRequests: { url: string; key: string | undefined }[];
  adzunaRequests: string[];
  /** Slugs that answer 404, as a board that does not exist does. */
  missing: Set<string>;
}

/** Serves one board per company slug with an ETag and answers 304 to a matching conditional request. */
function fakeBoards(): FakeBoards {
  const requested: string[] = [];
  const baRequests: FakeBoards["baRequests"] = [];
  const adzunaRequests: string[] = [];
  const missing = new Set<string>();
  const transport: Transport = async (request: TransportRequest) => {
    if (new URL(request.url).host === "rest.arbeitsagentur.de") {
      baRequests.push({ url: request.url, key: request.headers?.["X-API-Key"] });
      return { status: 200, text: baSearch, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "api.adzuna.com") {
      adzunaRequests.push(request.url);
      return { status: 200, text: adzunaSearch, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "www.arbeitnow.com") {
      requested.push("arbeitnow");
      return { status: 200, text: arbeitnowPage, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "api.smartrecruiters.com") {
      requested.push("smartrecruiters");
      return { status: 200, text: smartrecruitersList, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host.endsWith(".recruitee.com")) {
      requested.push("recruitee");
      return { status: 200, text: recruiteeOffers, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host.endsWith(".jobs.personio.de")) {
      requested.push("personio");
      return { status: 200, text: personioFeed, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "api.lever.co") {
      requested.push("lever");
      return { status: 200, text: leverBoard, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "jobicy.com") {
      requested.push("jobicy");
      return { status: 200, text: jobicyFeed, headers: {}, bytes: BOARD_BYTES };
    }
    if (new URL(request.url).host === "remotive.com") {
      requested.push("remotive");
      return { status: 200, text: remotiveJobs, headers: {}, bytes: BOARD_BYTES };
    }
    const slug = decodeURIComponent(new URL(request.url).pathname.split("/").pop() ?? "");
    requested.push(slug);
    if (missing.has(slug)) return { status: 404, text: "Not Found", headers: {}, bytes: 9 };
    if (request.validators?.etag === `"${slug}"`) return { status: 304, text: "", headers: {}, bytes: 100 };
    return { status: 200, text: boardOf(slug), headers: { etag: `"${slug}"` }, bytes: BOARD_BYTES };
  };
  return { transport, requested, baRequests, adzunaRequests, missing };
}

interface Workspace {
  directory: string;
  /** Runs `job-radar <args>` with the given environment at the given time. */
  run(args: string[], options?: { env?: Record<string, string>; at?: number }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  snapshot(): { fetchedAt: string; sources: Record<string, unknown>[]; jobs: { id: string }[]; credits: { id: string }[] };
  boards: FakeBoards;
  /** Every key and value written to the cache so far, as text. */
  cacheContents(): string;
}

function workspace(): Workspace {
  const directory = join(mkdtempSync(join(tmpdir(), "job-radar-cli-")), ".job-radar");
  const boards = fakeBoards();
  const inner = memoryCacheStore();
  const written: string[] = [];
  const cache: CacheStore = { ...inner, set: async (key, value) => { written.push(key, value); await inner.set(key, value); } };
  return {
    directory,
    boards,
    cacheContents: () => written.join("\n"),
    async run(args, { env = {}, at = START } = {}) {
      let stdout = "";
      let stderr = "";
      const exitCode = await runCli(args, {
        transport: boards.transport,
        cache,
        // Without a selection every official source runs; most tests are about Ashby only.
        env: { JOB_RADAR_SOURCES: "ashby", ...env },
        directory,
        now: () => at,
        stdout: (text) => (stdout += text),
        stderr: (text) => (stderr += text),
      });
      return { exitCode, stdout, stderr };
    },
    snapshot: () => JSON.parse(readFileSync(join(directory, "snapshot.json"), "utf8")),
  };
}

function writeLocalFile(path: string, content: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
}

describe("job-radar snapshot", () => {
  it("fetches the starter list and writes the jobs and the source status to the data directory", async () => {
    const w = workspace();
    const { exitCode, stderr } = await w.run(["snapshot"]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    const snapshot = w.snapshot();
    expect(snapshot.fetchedAt).toBe("2026-12-05T10:00:00.000Z");
    expect(snapshot.jobs.map(({ id }) => id).sort()).toEqual(
      starterSlugs.map((slug) => `ashby:${slug}-11111111-1111-4111-8111-111111111111`).sort(),
    );
    expect(snapshot.sources).toHaveLength(1);
    expect(snapshot.sources[0]).toMatchObject({ source: "ashby", state: "ok", jobs: starterSlugs.length, bytes: BOARD_BYTES * starterSlugs.length });
    expect([...w.boards.requested].sort()).toEqual([...starterSlugs].sort());
  });

  it("prints a status table with source, jobs, origin, age and bytes", async () => {
    const w = workspace();
    const first = await w.run(["snapshot"]);
    const [header, row] = first.stdout.split("\n");
    expect(header?.split(/\s{2,}/)).toEqual(["Source", "Jobs", "Origin", "Age", "Bytes", "Note"]);
    expect(row?.split(/\s{2,}/)).toEqual(["Ashby", String(starterSlugs.length), "loaded", "-", "6.0 KB"]);

    const second = await w.run(["snapshot"], { at: START + HOUR });
    expect(second.stdout.split("\n")[1]?.split(/\s{2,}/)).toEqual(["Ashby", String(starterSlugs.length), "cache", "1 h", "0 B"]);
  });

  it("keeps Remotive's answer for 6 hours but asks Jobicy again after 3 hours, because Remotive asks for few requests", async () => {
    const w = workspace();
    const env = { JOB_RADAR_SOURCES: "jobicy,remotive" };
    await w.run(["snapshot"], { env });
    await w.run(["snapshot"], { env, at: START + 3 * HOUR });
    expect(w.boards.requested.filter((id) => id === "remotive")).toHaveLength(1);
    expect(w.boards.requested.filter((id) => id === "jobicy")).toHaveLength(2);
    await w.run(["snapshot"], { env, at: START + 7 * HOUR });
    expect(w.boards.requested.filter((id) => id === "remotive")).toHaveLength(2);
  });

  it("still runs Recruitee when JOB_RADAR_SOURCES names it", async () => {
    const w = workspace();
    const { exitCode } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: "recruitee" } });
    expect(exitCode).toBe(0);
    expect(w.snapshot().sources[0]).toMatchObject({ source: "recruitee", state: "ok", jobs: 3 });
  });

  it("merges the local company list with the starter list", async () => {
    const w = workspace();
    writeLocalFile(join(w.directory, "companies.json"), [
      { system: "ashby", slug: "LocalCo", name: "Local Co" },
      { system: "ashby", slug: starterSlugs[0] },
    ]);

    const { exitCode } = await w.run(["snapshot"]);

    expect(exitCode).toBe(0);
    expect([...w.boards.requested].sort()).toEqual([...starterSlugs, "LocalCo"].sort());
    const local = w.snapshot().jobs.find(({ id }) => id.includes("LocalCo"));
    expect(local).toMatchObject({ company: "Local Co" });
  });

  it("reads the local company list from the path in JOB_RADAR_COMPANIES", async () => {
    const w = workspace();
    const elsewhere = join(mkdtempSync(join(tmpdir(), "job-radar-lists-")), "my-companies.json");
    writeLocalFile(elsewhere, [{ system: "ashby", slug: "ElsewhereCo" }]);

    const { exitCode } = await w.run(["snapshot"], { env: { JOB_RADAR_COMPANIES: elsewhere } });

    expect(exitCode).toBe(0);
    expect(w.boards.requested).toContain("ElsewhereCo");
  });

  it("rejects a local company list that breaks the schema and writes nothing", async () => {
    const w = workspace();
    writeLocalFile(join(w.directory, "companies.json"), [{ system: "nosuchsystem", slug: "example" }]);

    const { exitCode, stdout, stderr } = await w.run(["snapshot"]);

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/^INVALID_CONFIG: .*companies\.json: companies\[0\]: unknown system "nosuchsystem"/);
    expect(existsSync(join(w.directory, "snapshot.json"))).toBe(false);
    expect(w.boards.requested).toEqual([]);
  });

  it("rejects a local company list that is no JSON", async () => {
    const w = workspace();
    writeLocalFile(join(w.directory, "companies.json"), "not json");

    const { exitCode, stderr } = await w.run(["snapshot"]);

    expect(exitCode).toBe(2);
    expect(stderr).toMatch(/^INVALID_CONFIG: .*companies\.json.* is not valid JSON/);
  });

  it("rejects a company list path that does not exist", async () => {
    const w = workspace();

    const { exitCode, stderr } = await w.run(["snapshot"], { env: { JOB_RADAR_COMPANIES: join(w.directory, "missing.json") } });

    expect(exitCode).toBe(2);
    expect(stderr).toMatch(/^INVALID_CONFIG: .*missing\.json.* does not exist/);
  });

  it("keeps the jobs of the companies that answer and reports the one that does not", async () => {
    const w = workspace();
    const [unknown, ...others] = starterSlugs;
    w.boards.missing.add(unknown ?? "");

    const { exitCode, stdout } = await w.run(["snapshot"]);

    expect(exitCode).toBe(0);
    expect(w.snapshot().jobs).toHaveLength(others.length);
    expect(w.snapshot().sources[0]).toMatchObject({ state: "partial" });
    expect(stdout).toContain(`${unknown}: `);
  });

  it("exits 1 and keeps the previous snapshot when no source loads anything", async () => {
    const w = workspace();
    await w.run(["snapshot"]);
    const before = w.snapshot();
    for (const slug of starterSlugs) w.boards.missing.add(slug);

    const { exitCode, stdout } = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "off" }, at: START + HOUR });

    expect(exitCode).toBe(1);
    expect(stdout).toContain("Ashby");
    expect(stdout).toContain("No source loaded; the snapshot was not changed");
    expect(w.snapshot()).toEqual(before);
  });

  it("writes no snapshot file when the first run loads nothing", async () => {
    const w = workspace();
    for (const slug of starterSlugs) w.boards.missing.add(slug);

    const { exitCode } = await w.run(["snapshot"]);

    expect(exitCode).toBe(1);
    expect(existsSync(join(w.directory, "snapshot.json"))).toBe(false);
  });

  it("counts each company once", async () => {
    const w = workspace();
    writeLocalFile(join(w.directory, "companies.json"), [{ system: "ashby", slug: starterSlugs[0] }, { system: "ashby", slug: "LocalCo" }]);

    const { stdout } = await w.run(["snapshot"]);

    expect(stdout).toContain(`from ${starterSlugs.length + 1} companies`);
  });

  it("reports an unwritable data directory as an error, not a crash", async () => {
    const w = workspace();
    mkdirSync(join(w.directory, "snapshot.json"), { recursive: true });

    const { exitCode, stderr } = await w.run(["snapshot"]);

    expect(exitCode).toBe(2);
    expect(stderr).toMatch(/^INVALID_CONFIG: Could not write the snapshot/);
  });

  describe("source attribution", () => {
    it("names the active sources with their link in the snapshot file and on the console", async () => {
      const w = workspace();
      const { exitCode, stdout } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: "ashby,arbeitnow" } });

      expect(exitCode).toBe(0);
      const credits = w.snapshot().credits;
      expect(credits).toEqual([
        { id: "ashby", label: "Ashby", siteUrl: "https://www.ashbyhq.com" },
        {
          id: "arbeitnow",
          label: "Arbeitnow",
          siteUrl: expect.stringMatching(/^https:\/\//),
          attribution: { text: "Jobs from Arbeitnow", url: "https://www.arbeitnow.com" },
        },
      ]);
      const lines = stdout.split("\n");
      const start = lines.indexOf("Sources:");
      expect(lines.slice(start)).toEqual([
        "Sources:",
        "  Ashby: https://www.ashbyhq.com",
        "  Arbeitnow: Jobs from Arbeitnow, https://www.arbeitnow.com",
        "",
      ]);
    });

    it("leaves out a source that was skipped", async () => {
      const w = workspace();
      const { stdout } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: "ashby,ba" } });

      expect(w.snapshot().credits.map(({ id }) => id)).toEqual(["ashby"]);
      expect(stdout).not.toContain("Bundesagentur:");
    });
  });

  describe("environment options", () => {
    it("JOB_RADAR_CACHE_MODE=force asks the sources again within the freshness window", async () => {
      const w = workspace();
      await w.run(["snapshot"]);
      w.boards.requested.length = 0;

      const { stdout } = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "force" }, at: START + HOUR });

      expect(w.boards.requested).toHaveLength(starterSlugs.length);
      expect(stdout.split("\n")[1]?.split(/\s{2,}/).slice(0, 4)).toEqual(["Ashby", String(starterSlugs.length), "unchanged", "0 min"]);
    });

    it("JOB_RADAR_CACHE_MODE=cached sends no request and fails for what is not cached", async () => {
      const w = workspace();
      const cold = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "cached" } });
      expect(cold.exitCode).toBe(1);
      expect(w.boards.requested).toEqual([]);

      await w.run(["snapshot"]);
      w.boards.requested.length = 0;
      const warm = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "cached" }, at: START + 100 * HOUR });
      expect(warm.exitCode).toBe(0);
      expect(w.boards.requested).toEqual([]);
      expect(w.snapshot().jobs).toHaveLength(starterSlugs.length);
    });

    it("JOB_RADAR_CACHE_MODE=off neither reads nor writes the cache", async () => {
      const w = workspace();
      await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "off" } });
      const again = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "off" }, at: START + 1000 });

      expect(w.boards.requested).toHaveLength(2 * starterSlugs.length);
      expect(again.stdout.split("\n")[1]).toContain("loaded");
      const cached = await w.run(["snapshot"], { env: { JOB_RADAR_CACHE_MODE: "cached" } });
      expect(cached.exitCode).toBe(1);
    });

    it("JOB_RADAR_SOURCES selects sources by id", async () => {
      const w = workspace();
      const { exitCode } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: " ashby " } });
      expect(exitCode).toBe(0);
      expect(w.snapshot().sources.map((status) => status["source"])).toEqual(["ashby"]);
    });

    it("runs Greenhouse, SmartRecruiters, Personio, Jobicy, Remotive and Arbeitnow with the other official sources when no source is selected, and leaves Recruitee off", async () => {
      const w = workspace();
      const { exitCode } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: "", JOB_RADAR_ROLE_FILTER: "off" } });
      expect(exitCode).toBe(0);
      const snapshot = w.snapshot();
      expect(snapshot.sources.map((status) => status["source"])).toEqual(["ashby", "arbeitnow", "lever", "greenhouse", "smartrecruiters", "personio", "jobicy", "remotive"]);
      expect(snapshot.sources[5]).toMatchObject({ source: "personio", state: "ok", jobs: 3 });
      expect(snapshot.sources[2]).toMatchObject({ source: "lever", state: "ok", jobs: 3 });
      expect(snapshot.sources[1]).toMatchObject({ source: "arbeitnow", state: "ok", jobs: 3 });
      expect(snapshot.sources[4]).toMatchObject({ source: "smartrecruiters", state: "ok" });
      expect(snapshot.sources[6]).toMatchObject({ source: "jobicy", state: "ok", jobs: 4 });
      expect(snapshot.sources[7]).toMatchObject({ source: "remotive", state: "ok", jobs: 4 });
      expect(snapshot.jobs.filter(({ id }) => id.startsWith("arbeitnow:")).map(({ id }) => id)).toEqual([
        "arbeitnow:example-engineer-berlin-100001",
        "arbeitnow:example-analyst-remote-100002",
        "arbeitnow:example-support-homeoffice-100003",
      ]);
    });

    it("filters Arbeitnow by the role presets unless the role filter is off", async () => {
      const w = workspace();
      const { exitCode, stdout } = await w.run(["snapshot"], { env: { JOB_RADAR_SOURCES: "arbeitnow" } });
      expect(exitCode).toBe(0);
      expect(w.snapshot().sources[0]).toMatchObject({ source: "arbeitnow", state: "ok", jobs: 0, filtered: { role: 3 } });
      expect(stdout).toContain("3 off role");
    });

    it.each([
      ["an unknown source", { JOB_RADAR_SOURCES: "ashby,nosuchsource" }, 'unknown source "nosuchsource"; known sources: ashby, arbeitnow, lever, greenhouse, smartrecruiters, personio, recruitee, ba, jobicy, himalayas, remotive, adzuna, workable'],
      ["an unknown cache mode", { JOB_RADAR_CACHE_MODE: "sometimes" }, 'JOB_RADAR_CACHE_MODE must be one of stale, force, cached, off, not "sometimes"'],
    ])("rejects %s", async (_label, env, message) => {
      const w = workspace();
      const { exitCode, stderr } = await w.run(["snapshot"], { env });
      expect(exitCode).toBe(2);
      expect(stderr).toBe(`INVALID_CONFIG: ${message}\n`);
      expect(w.boards.requested).toEqual([]);
    });
  });

  describe("search terms and keys", () => {
    const baEnv = { JOB_RADAR_SOURCES: "ba", JOB_RADAR_BA_API_KEY: BA_KEY, JOB_RADAR_ROLE_FILTER: "off", JOB_RADAR_SEARCH_TERMS: " Example Developer, Platform ,," };

    it("runs the Bundesagentur with the terms of JOB_RADAR_SEARCH_TERMS and the key of its credential variable", async () => {
      const w = workspace();
      const { exitCode, stdout } = await w.run(["snapshot"], { env: baEnv });

      expect(exitCode).toBe(0);
      // The fixture says 230 results, so each term is read for 3 pages, the page limit of the plugin.
      const searches = w.boards.baRequests.map(({ url }) => new URL(url).searchParams);
      expect(searches.filter((search) => search.get("page") === "1").map((search) => search.get("was"))).toEqual(["Example Developer", "Platform"]);
      expect(searches).toHaveLength(6);
      expect(w.boards.baRequests.every(({ key }) => key === BA_KEY)).toBe(true);
      expect(w.snapshot().sources[0]).toMatchObject({ source: "ba", state: "ok", jobs: 4, dropped: 6 });
      expect(stdout).toContain("Bundesagentur");
    });

    it("never writes the key into the snapshot, the output or a request URL", async () => {
      const w = workspace();
      const { stdout, stderr } = await w.run(["snapshot"], { env: baEnv });

      expect(stdout + stderr).not.toContain(BA_KEY);
      expect(readFileSync(join(w.directory, "snapshot.json"), "utf8")).not.toContain(BA_KEY);
      expect(w.boards.baRequests.every(({ url }) => !url.includes(BA_KEY))).toBe(true);
    });

    describe("Adzuna, whose keys travel in the request URL", () => {
      const APP_ID = "invented-app-id-0001";
      const APP_KEY = "invented-app-key-0002";
      const adzunaEnv = { JOB_RADAR_SOURCES: "adzuna", JOB_RADAR_ADZUNA_APP_ID: APP_ID, JOB_RADAR_ADZUNA_APP_KEY: APP_KEY, JOB_RADAR_ROLE_FILTER: "off", JOB_RADAR_SEARCH_TERMS: "Example Developer" };

      it("sends both keys to Adzuna and never writes them into the snapshot, the output or the cache", async () => {
        const w = workspace();
        const { exitCode, stdout, stderr } = await w.run(["snapshot"], { env: adzunaEnv });

        expect(exitCode).toBe(0);
        expect(w.boards.adzunaRequests[0]).toContain(`app_id=${APP_ID}&app_key=${APP_KEY}`);
        // The fixture says 120 results, so the plugin reads its default of 2 pages, each of which has the one unreadable entry.
        expect(w.boards.adzunaRequests).toHaveLength(2);
        expect(w.snapshot().sources[0]).toMatchObject({ source: "adzuna", state: "ok", jobs: 4, dropped: 2 });
        for (const text of [stdout, stderr, readFileSync(join(w.directory, "snapshot.json"), "utf8"), w.cacheContents()]) {
          expect(text).not.toContain(APP_ID);
          expect(text).not.toContain(APP_KEY);
        }
      });

      it("sends nothing and hints at `job-radar setup` while a key is missing", async () => {
        const w = workspace();
        const { stdout } = await w.run(["snapshot"], { env: { ...adzunaEnv, JOB_RADAR_ADZUNA_APP_KEY: "" } });

        expect(w.boards.adzunaRequests).toEqual([]);
        expect(stdout).toContain("Hint: no key for Adzuna; run `job-radar setup` to add it.");
      });
    });

    it("skips the Bundesagentur with 'no key' and sends no request while the key is missing", async () => {
      const w = workspace();
      const { stdout } = await w.run(["snapshot"], { env: { ...baEnv, JOB_RADAR_BA_API_KEY: "" } });

      expect(stdout).toMatch(/Bundesagentur für Arbeit\s+0\s+-\s+-\s+0 B\s+no key/);
      expect(w.boards.baRequests).toEqual([]);
    });

    it("prints a one-line hint naming `job-radar setup` for a source skipped for a missing key", async () => {
      const w = workspace();
      const { stdout } = await w.run(["snapshot"], { env: { ...baEnv, JOB_RADAR_BA_API_KEY: "" } });

      const hints = stdout.split("\n").filter((line) => line.includes("job-radar setup"));
      expect(hints).toEqual(["Hint: no key for Bundesagentur für Arbeit; run `job-radar setup` to add it."]);
    });

    it("prints no hint when the key is set, or when the source is skipped for another reason", async () => {
      const w = workspace();
      const withKey = await w.run(["snapshot"], { env: baEnv });
      expect(withKey.stdout).not.toContain("job-radar setup");

      writeLocalFile(join(w.directory, "presets.json"), { roles: [{ id: "silent", label: "Silent", titlePatterns: ["x"] }] });
      const noTerms = await w.run(["snapshot"], { env: { ...baEnv, JOB_RADAR_SEARCH_TERMS: "", JOB_RADAR_ROLES: "silent" } });
      expect(noTerms.stdout).not.toContain("job-radar setup");
    });

    it("has nothing to search when neither the environment nor the active presets give search terms", async () => {
      const w = workspace();
      writeLocalFile(join(w.directory, "presets.json"), { roles: [{ id: "silent", label: "Silent", titlePatterns: ["x"] }] });
      const { stdout } = await w.run(["snapshot"], { env: { ...baEnv, JOB_RADAR_SEARCH_TERMS: "", JOB_RADAR_ROLES: "silent" } });

      expect(stdout).toContain("No companies or search terms configured");
      expect(w.boards.baRequests).toEqual([]);
    });

    describe("without JOB_RADAR_SEARCH_TERMS", () => {
      const env = { JOB_RADAR_SOURCES: "ba", JOB_RADAR_BA_API_KEY: BA_KEY, JOB_RADAR_ROLE_FILTER: "off" };
      const firstPageTerms = (w: ReturnType<typeof workspace>) =>
        w.boards.baRequests.map(({ url }) => new URL(url).searchParams).filter((search) => search.get("page") === "1").map((search) => search.get("was"));

      it("runs one broad search when no role is chosen, and says so in the status line", async () => {
        const w = workspace();
        const { stdout } = await w.run(["snapshot"], { env });

        expect(firstPageTerms(w)).toEqual(["Software"]);
        expect(stdout).toContain("search: Software");
      });

      it("searches only with the terms of the roles in JOB_RADAR_ROLES", async () => {
        const w = workspace();
        const { stdout } = await w.run(["snapshot"], { env: { ...env, JOB_RADAR_ROLES: "backend" } });

        expect(firstPageTerms(w)).toEqual(["Backend Engineer", "Backend Developer"]);
        expect(stdout).toContain("search: Backend Engineer, Backend Developer");
      });

      it("searches with the search terms of the presets file when it names some", async () => {
        const w = workspace();
        writeLocalFile(join(w.directory, "presets.json"), { searchTerms: ["Example Welder"] });
        await w.run(["snapshot"], { env });

        expect(firstPageTerms(w)).toEqual(["Example Welder"]);
      });

      it("searches with the terms of a role defined in the presets file", async () => {
        const w = workspace();
        writeLocalFile(join(w.directory, "presets.json"), { roles: [{ id: "welding", label: "Welding", titlePatterns: ["weld"], searchTerms: ["Example Welder"] }] });
        await w.run(["snapshot"], { env });

        expect(firstPageTerms(w)).toEqual(["Example Welder"]);
      });

      it("lets JOB_RADAR_SEARCH_TERMS override the chosen roles", async () => {
        const w = workspace();
        const { stdout } = await w.run(["snapshot"], { env: { ...env, JOB_RADAR_ROLES: "backend", JOB_RADAR_SEARCH_TERMS: "Platform" } });

        expect(firstPageTerms(w)).toEqual(["Platform"]);
        expect(stdout).toContain("search: Platform");
      });
    });

    it("leaves the unofficial Bundesagentur off unless it is selected", async () => {
      const w = workspace();
      await w.run(["snapshot"], { env: { ...baEnv, JOB_RADAR_SOURCES: "" } });

      expect(w.boards.baRequests).toEqual([]);
      expect(w.snapshot().sources.map((status) => status["source"])).not.toContain("ba");
    });
  });

  it("takes no arguments", async () => {
    const w = workspace();
    const { exitCode, stderr } = await w.run(["snapshot", "extra"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("job-radar [--cache-dir <directory>] snapshot");
  });

  it("keeps its cache in the cache directory of the CLI, not in the data directory", async () => {
    const w = workspace();
    const cacheDirectory = join(mkdtempSync(join(tmpdir(), "job-radar-cache-")), "cache");
    let stdout = "";

    const exitCode = await runCli(["snapshot"], {
      transport: w.boards.transport,
      env: { JOB_RADAR_SOURCES: "ashby", JOB_RADAR_CACHE_DIR: cacheDirectory },
      directory: w.directory,
      now: () => START,
      stdout: (text) => (stdout += text),
      stderr: () => undefined,
    });

    expect(exitCode).toBe(0);
    expect(readdirSync(cacheDirectory).length).toBeGreaterThan(0);
    expect(existsSync(join(w.directory, "cache"))).toBe(false);
    expect(stdout).toContain("loaded");
  });
});
