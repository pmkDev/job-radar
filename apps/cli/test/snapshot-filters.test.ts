import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { jobSummary, memoryCacheStore, type SourcePlugin, type Transport } from "@job-radar/core";
import { runCli } from "../src/cli.js";

interface Listing {
  id: string;
  title: string;
  company: string;
  locations: string[];
  postedAt?: string;
}

const BOARD_JOBS: Listing[] = [
  { id: "1", title: "Backend Engineer (m/w/d)", company: "Acme Robotics GmbH", locations: ["Munich"] },
  { id: "2", title: "Office Manager", company: "Acme Robotics GmbH", locations: ["Austin, TX"] },
];

const FEED_JOBS: Listing[] = [
  { id: "f1", title: "Backend Engineer", company: "Acme Robotics", locations: ["München"], postedAt: "2026-12-01" },
  { id: "f2", title: "Data Engineer", company: "Other Works", locations: ["Berlin"], postedAt: "2026-10-01" },
  { id: "f3", title: "Head of Sales", company: "Other Works", locations: ["Berlin"] },
];

function toJobs(source: string, listings: readonly Listing[]) {
  return listings.map(({ id, ...rest }) => jobSummary({ source, nativeId: id, url: `https://${source}.test/${id}`, ...rest }));
}

/** An invented board under the id "ashby", so that the starter list and the local company list feed it. */
const fakeBoard: SourcePlugin = {
  id: "ashby",
  label: "Fake board",
  kind: "board",
  site: "https://board.test",
  format: "json",
  official: true,
  terms: { url: "https://board.test/terms" },
  credentials: [],
  requests: ({ companies = [] }) => companies.map((company) => ({ url: `https://board.test/${company.slug}`, label: company.slug, context: { company } })),
  parse: (_body, context) => ({ jobs: context.company?.slug === "LocalCo" ? toJobs("ashby", BOARD_JOBS) : [] }),
};

/** An invented aggregator that is asked once per search term and always answers the same three jobs. */
const fakeFeed: SourcePlugin = {
  id: "feed",
  label: "Fake feed",
  kind: "aggregator",
  site: "https://feed.test",
  format: "json",
  official: true,
  terms: { url: "https://feed.test/terms" },
  credentials: [],
  requests: ({ searchTerms = [] }) => searchTerms.map((term) => ({ url: `https://feed.test/search?q=${encodeURIComponent(term)}`, label: term })),
  parse: () => ({ jobs: toJobs("feed", FEED_JOBS) }),
  settings: { maxAgeDays: { max: 60 } },
};

function setup() {
  const directory = join(mkdtempSync(join(tmpdir(), "job-radar-filters-")), ".job-radar");
  const terms: string[] = [];
  const transport: Transport = async (request) => {
    const url = new URL(request.url);
    if (url.hostname === "feed.test") terms.push(url.searchParams.get("q") ?? "");
    return { status: 200, text: "{}", headers: {}, bytes: 2 };
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "companies.json"), JSON.stringify([{ system: "ashby", slug: "LocalCo" }]));
  return {
    directory,
    /** The search terms the aggregator was asked, in request order. */
    terms,
    writeLocal(name: string, content: unknown) {
      const path = join(directory, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
      return path;
    },
    async run(env: Record<string, string> = {}) {
      let stdout = "";
      let stderr = "";
      const exitCode = await runCli(["snapshot"], {
        transport,
        cache: memoryCacheStore(),
        plugins: [fakeBoard, fakeFeed],
        env: { JOB_RADAR_CACHE_MODE: "off", ...env },
        directory,
        now: () => Date.parse("2026-12-05T10:00:00.000Z"),
        stdout: (text) => (stdout += text),
        stderr: (text) => (stderr += text),
      });
      return { exitCode, stdout, stderr };
    },
    jobIds(): string[] {
      const snapshot = JSON.parse(readFileSync(join(directory, "snapshot.json"), "utf8")) as { jobs: { id: string }[] };
      return snapshot.jobs.map(({ id }) => id).sort();
    },
  };
}

describe("job-radar snapshot filters and de-duplication", () => {
  it("de-duplicates across sources, prefers the board and filters the aggregator by the generic role presets", async () => {
    const w = setup();

    const { exitCode, stdout } = await w.run();

    expect(exitCode).toBe(0);
    expect(w.jobIds()).toEqual(["ashby:1", "ashby:2", "feed:f2"]);
    const rows = stdout.split("\n").map((line) => line.split(/\s{2,}/));
    const feedRow = rows.find(([source]) => source === "Fake feed");
    expect(feedRow?.slice(0, 3)).toEqual(["Fake feed", "1", "loaded"]);
    expect(feedRow?.at(-1)).toBe("1 off role, 1 duplicate");
    expect(rows.find(([source]) => source === "Fake board")?.[1]).toBe("2");
  });

  it("asks the aggregator for the search terms of the generic role presets", async () => {
    const w = setup();

    await w.run();

    expect(w.terms).toContain("Backend Engineer");
    expect(w.terms).toContain("Product Manager");
    expect(new Set(w.terms).size).toBe(w.terms.length);
  });

  it("JOB_RADAR_SEARCH_TERMS replaces the terms of the presets and of the presets file", async () => {
    const w = setup();
    w.writeLocal("presets.json", { searchTerms: ["Rust Engineer"] });

    await w.run({ JOB_RADAR_SEARCH_TERMS: "Example Developer, Platform" });

    expect(w.terms.sort()).toEqual(["Example Developer", "Platform"]);
  });

  it("JOB_RADAR_REGION keeps the jobs of that region, boards and aggregators alike", async () => {
    const w = setup();

    const { exitCode, stdout } = await w.run({ JOB_RADAR_REGION: "dach" });

    expect(exitCode).toBe(0);
    expect(w.jobIds()).toEqual(["ashby:1", "feed:f2"]);
    expect(stdout).toContain("1 outside region");
  });

  it("JOB_RADAR_ROLE_FILTER=off keeps every aggregator job", async () => {
    const w = setup();

    await w.run({ JOB_RADAR_ROLE_FILTER: "off" });

    expect(w.jobIds()).toEqual(["ashby:1", "ashby:2", "feed:f2", "feed:f3"]);
  });

  it("JOB_RADAR_ROLES narrows the filter and the search terms to the named presets", async () => {
    const w = setup();

    await w.run({ JOB_RADAR_ROLES: "data, product" });

    expect(w.terms.sort()).toEqual(["Data Analyst", "Data Engineer", "Data Scientist", "Product Manager", "Product Owner"]);
    expect(w.jobIds()).toEqual(["ashby:1", "ashby:2", "feed:f2"]);
  });

  describe("local presets", () => {
    it("adds the user's own regions, roles and search terms to the generic ones", async () => {
      const w = setup();
      w.writeLocal("presets.json", {
        regions: [{ id: "bavaria", label: "Bavaria", places: ["Munich", "München"] }],
        roles: [{ id: "sales", label: "Sales leadership", titlePatterns: ["head of sales"], searchTerms: ["Head of Sales"] }],
        searchTerms: ["Rust Engineer"],
      });

      const { exitCode } = await w.run({ JOB_RADAR_REGION: "bavaria" });

      expect(exitCode).toBe(0);
      expect(w.terms).toContain("Rust Engineer");
      expect(w.terms).toContain("Head of Sales");
      expect(w.terms).toContain("Backend Engineer");
      expect(w.jobIds()).toEqual(["ashby:1"]);
    });

    it("lets a local preset replace a generic one with the same id", async () => {
      const w = setup();
      w.writeLocal("presets.json", { roles: [{ id: "data", label: "Data", titlePatterns: ["head of sales"], searchTerms: ["Sales Lead"] }] });

      await w.run({ JOB_RADAR_ROLES: "data" });

      expect(w.terms).toEqual(["Sales Lead"]);
      expect(w.jobIds()).toEqual(["ashby:1", "ashby:2", "feed:f3"]);
    });

    it("applies the per-source settings of the presets file", async () => {
      const w = setup();
      w.writeLocal("presets.json", { sources: { feed: { maxAgeDays: 30 } } });

      const { exitCode, stdout } = await w.run();

      expect(exitCode).toBe(0);
      expect(w.jobIds()).toEqual(["ashby:1", "ashby:2"]);
      expect(stdout).toMatch(/Fake feed .*1 too old, 1 off role, 1 duplicate\n/);
    });

    it("reads the presets from the path in JOB_RADAR_PRESETS", async () => {
      const w = setup();
      const path = join(mkdtempSync(join(tmpdir(), "job-radar-presets-")), "mine.json");
      writeFileSync(path, JSON.stringify({ searchTerms: ["Rust Engineer"] }));

      const { exitCode } = await w.run({ JOB_RADAR_PRESETS: path });

      expect(exitCode).toBe(0);
      expect(w.terms).toContain("Rust Engineer");
    });
  });

  describe("invalid options", () => {
    it.each([
      ["an unknown region", { JOB_RADAR_REGION: "atlantis" }, undefined, /^INVALID_CONFIG: unknown region "atlantis"; known regions: dach, dach-or-remote, europe, germany, us, remote-worldwide\n$/],
      ["an unknown role", { JOB_RADAR_ROLES: "data,wizard" }, undefined, /^INVALID_CONFIG: unknown role preset "wizard"; known presets: backend, .*design\n$/],
      ["a role filter that is neither on nor off", { JOB_RADAR_ROLE_FILTER: "maybe" }, undefined, /^INVALID_CONFIG: JOB_RADAR_ROLE_FILTER must be on or off, not "maybe"\n$/],
      ["presets that are no JSON", {}, "not json", /^INVALID_CONFIG: .*presets\.json is not valid JSON\n$/],
      ["presets that are no object", {}, [], /^INVALID_CONFIG: .*presets\.json: expected an object/],
      ["presets with an unknown key", {}, { colours: [] }, /^INVALID_CONFIG: .*presets\.json: unknown key "colours"/],
      ["a broken region definition", {}, { regions: [{ id: "x" }] }, /^INVALID_CONFIG: .*presets\.json: Invalid region definitions: entry 1 needs a label/],
      ["a broken role preset", {}, { roles: [{ id: "x", label: "X", titlePatterns: ["(["] }] }, /^INVALID_CONFIG: .*presets\.json: Invalid role presets: .*not a regular expression/],
      ["search terms that are no strings", {}, { searchTerms: [1] }, /^INVALID_CONFIG: .*presets\.json: searchTerms must be a list of non-empty strings/],
      ["settings of an unknown source", {}, { sources: { nosuchsource: {} } }, /^INVALID_CONFIG: .*presets\.json: unknown source "nosuchsource" in sources; known sources: ashby, feed\n$/],
      ["a broken source setting", {}, { sources: { feed: { maxPages: 0 } } }, /^INVALID_CONFIG: .*presets\.json: Invalid source settings: "feed": maxPages must be a whole number of at least 1, got 0\n$/],
      ["a setting above the source's bound", {}, { sources: { feed: { maxAgeDays: 61 } } }, /^INVALID_CONFIG: .*presets\.json: sources\.feed: maxAgeDays must be at most 60, got 61\n$/],
    ])("rejects %s and writes nothing", async (_label, env, presets, message) => {
      const w = setup();
      if (presets !== undefined) w.writeLocal("presets.json", presets);

      const { exitCode, stdout, stderr } = await w.run(env);

      expect(exitCode).toBe(2);
      expect(stdout).toBe("");
      expect(stderr).toMatch(message);
      expect(w.terms).toEqual([]);
    });

    it("rejects a presets path that does not exist", async () => {
      const w = setup();
      const { exitCode, stderr } = await w.run({ JOB_RADAR_PRESETS: join(w.directory, "missing.json") });
      expect(exitCode).toBe(2);
      expect(stderr).toMatch(/^INVALID_CONFIG: .*missing\.json does not exist/);
    });
  });
});
