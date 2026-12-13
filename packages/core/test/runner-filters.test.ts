import { describe, expect, it } from "vitest";
import {
  findRegion,
  jobSummary,
  runSources,
  type JobFields,
  type RegionDefinition,
  type RolePreset,
  type SourcePlugin,
  type Transport,
} from "@job-radar/core";

type Listing = Omit<JobFields, "source" | "nativeId" | "url" | "company"> & { id: string; company?: string };

/** An invented source: GET https://<id>.test/jobs answers `{ jobs: Listing[] }`. */
function plugin(id: string, kind: SourcePlugin["kind"], overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id,
    label: id,
    kind,
    site: `https://${id}.test`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.test/terms` },
    credentials: [],
    requests: () => [{ url: `https://${id}.test/jobs`, label: id }],
    parse(body) {
      const { jobs } = body as { jobs: Listing[] };
      return {
        jobs: jobs.map(({ id: nativeId, company = "Acme Robotics", ...rest }) =>
          jobSummary({ source: id, nativeId, company, url: `https://${id}.test/${nativeId}`, ...rest }),
        ),
      };
    },
    ...overrides,
  };
}

function listings(bySource: Record<string, Listing[]>): Transport {
  return async (request) => {
    const host = new URL(request.url).hostname.replace(/\.test$/, "");
    const text = JSON.stringify({ jobs: bySource[host] ?? [] });
    return { status: 200, text, headers: {}, bytes: text.length };
  };
}

const idsOf = (jobs: readonly { id: string }[]) => jobs.map(({ id }) => id);
const dach = findRegion("dach") as RegionDefinition;

describe("runSources region filter", () => {
  const transport = listings({
    board: [
      { id: "1", title: "Backend Engineer", locations: ["Berlin"] },
      { id: "2", title: "Backend Engineer", locations: ["Austin, TX"] },
      { id: "3", title: "Backend Engineer", locations: ["Remote - EMEA"], workModel: "remote" },
    ],
  });

  it("keeps the jobs of the region and reports how many it left out", async () => {
    const result = await runSources([plugin("board", "board")], { board: {} }, transport, { region: dach });

    expect(idsOf(result.jobs)).toEqual(["board:1"]);
    expect(result.sources[0]).toMatchObject({ state: "ok", jobs: 1, filtered: { region: 2 } });
  });

  it("takes wider terms for remote jobs when the region defines them", async () => {
    const dachOrRemote = findRegion("dach-or-remote") as RegionDefinition;

    const result = await runSources([plugin("board", "board")], { board: {} }, transport, { region: dachOrRemote });

    expect(idsOf(result.jobs)).toEqual(["board:1", "board:3"]);
  });

  it("applies a region the user defined", async () => {
    const texas: RegionDefinition = { id: "texas", label: "Texas", places: ["Austin"] };
    const result = await runSources([plugin("board", "board")], { board: {} }, transport, { region: texas });
    expect(idsOf(result.jobs)).toEqual(["board:2"]);
  });

  it("keeps every job without a region and leaves no filter counts", async () => {
    const result = await runSources([plugin("board", "board")], { board: {} }, transport);

    expect(result.jobs).toHaveLength(3);
    expect(result.sources[0]).not.toHaveProperty("filtered");
  });

  it("filters after the plugin's own keep", async () => {
    const keepOdd = plugin("board", "board", { keep: (job) => job.id !== "board:1" });
    const result = await runSources([keepOdd], { board: {} }, transport, { region: findRegion("dach-or-remote") as RegionDefinition });
    expect(idsOf(result.jobs)).toEqual(["board:3"]);
  });
});

describe("runSources open positions of a board", () => {
  const transport = listings({
    board: [
      { id: "1", title: "Backend Engineer", locations: ["Berlin"], board: "acme" },
      { id: "2", title: "Backend Engineer", locations: ["Austin, TX"], board: "acme" },
      { id: "3", title: "Backend Engineer", locations: ["Austin, TX"], board: "acme", postedAt: "2020-01-01" },
    ],
    feed: [{ id: "9", title: "Backend Engineer", locations: ["Berlin"] }],
  });

  it("counts the jobs the region and age filters leave out, so a filtered view still counts the whole board", async () => {
    const result = await runSources([plugin("board", "board")], { board: { settings: { maxAgeDays: 30 } } }, transport, {
      region: dach,
      now: () => Date.UTC(2026, 11, 12),
    });

    expect(result.jobs).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ filtered: { age: 1, region: 1 } });
    expect(result.sources[0]?.openPositions).toEqual([{ company: "name:acmerobotics", open: 3 }]);
  });

  it("counts zero for a configured company the board lists no job for, and never for an aggregator", async () => {
    const result = await runSources(
      [plugin("board", "board", { requests: () => [{ url: "https://board.test/jobs", label: "board" }] }), plugin("feed", "aggregator")],
      { board: { companies: [{ slug: "acme", name: "Acme Robotics" }, { slug: "gone", name: "Gone Works GmbH" }] }, feed: {} },
      transport,
    );

    expect(result.sources[0]?.openPositions).toEqual([
      { company: "name:acmerobotics", open: 3 },
      { company: "name:goneworks", open: 0 },
    ]);
    expect(result.sources[1]).not.toHaveProperty("openPositions");
  });
});

describe("runSources role filter", () => {
  const transport = listings({
    board: [
      { id: "1", title: "Office Manager" },
      { id: "2", title: "Backend Engineer" },
    ],
    feed: [
      { id: "1", title: "Sales Manager" },
      { id: "2", title: "Data Engineer (m/w/d)" },
      { id: "3", title: "Head of Sales" },
    ],
  });
  const plugins = [plugin("board", "board"), plugin("feed", "aggregator")];

  it("filters aggregators by the generic role presets and leaves boards alone", async () => {
    const result = await runSources(plugins, { board: {}, feed: {} }, transport);

    expect(idsOf(result.jobs)).toEqual(["board:1", "board:2", "feed:2"]);
    expect(result.sources.map(({ filtered }) => filtered)).toEqual([undefined, { role: 2 }]);
    expect(result.sources[1]).toMatchObject({ jobs: 1 });
  });

  it("can be switched off", async () => {
    const result = await runSources(plugins, { board: {}, feed: {} }, transport, { roles: false });
    expect(idsOf(result.jobs)).toEqual(["board:1", "board:2", "feed:1", "feed:2", "feed:3"]);
  });

  it("uses the presets the caller gives", async () => {
    const sales: RolePreset = { id: "sales", label: "Sales", titlePatterns: ["head of sales"], searchTerms: [] };
    const result = await runSources(plugins, { board: {}, feed: {} }, transport, { roles: [sales] });
    expect(idsOf(result.jobs)).toEqual(["board:1", "board:2", "feed:3"]);
  });

  it("combines with the region filter and counts each", async () => {
    const mixed = listings({
      feed: [
        { id: "1", title: "Data Engineer", locations: ["Berlin"] },
        { id: "2", title: "Data Engineer", locations: ["Austin, TX"] },
        { id: "3", title: "Head of Sales", locations: ["Berlin"] },
      ],
    });
    const result = await runSources([plugin("feed", "aggregator")], { feed: {} }, mixed, { region: dach });
    expect(idsOf(result.jobs)).toEqual(["feed:1"]);
    expect(result.sources[0]).toMatchObject({ filtered: { region: 1, role: 1 } });
  });
});

describe("runSources de-duplication", () => {
  const transport = listings({
    feed: [
      { id: "a", title: "Backend Engineer (m/w/d)", company: "Acme Robotics GmbH", locations: ["München"] },
      { id: "b", title: "Data Engineer", locations: ["Berlin"] },
    ],
    board: [{ id: "1", title: "Backend Engineer", locations: ["Munich"] }],
  });

  it("removes cross-source duplicates, prefers the board and reports them per source", async () => {
    const result = await runSources([plugin("feed", "aggregator"), plugin("board", "board")], { feed: {}, board: {} }, transport);

    expect(idsOf(result.jobs)).toEqual(["feed:b", "board:1"]);
    expect(result.sources.map(({ source, jobs, filtered }) => ({ source, jobs, filtered }))).toEqual([
      { source: "feed", jobs: 1, filtered: { duplicates: 1 } },
      { source: "board", jobs: 1, filtered: undefined },
    ]);
  });

  it("can be switched off", async () => {
    const result = await runSources([plugin("feed", "aggregator"), plugin("board", "board")], { feed: {}, board: {} }, transport, { dedupe: false });
    expect(result.jobs).toHaveLength(3);
  });

  it("removes a remote aggregator job that a board lists too", async () => {
    const remote = listings({
      feed: [{ id: "r", title: "Backend Engineer", locations: ["Anywhere in EMEA"], workModel: "remote" }],
      board: [{ id: "1", title: "Backend Engineer", locations: ["Berlin"] }],
    });
    const result = await runSources([plugin("feed", "aggregator"), plugin("board", "board")], { feed: {}, board: {} }, remote);
    expect(idsOf(result.jobs)).toEqual(["board:1"]);
  });

  it("keeps same-named jobs of one source", async () => {
    const twins = listings({ board: [{ id: "1", title: "Backend Engineer", locations: ["Berlin"] }, { id: "2", title: "Backend Engineer", locations: ["Berlin"] }] });
    const result = await runSources([plugin("board", "board")], { board: {} }, twins);
    expect(idsOf(result.jobs)).toEqual(["board:1", "board:2"]);
  });

  it("keeps a skipped or failing source's status intact", async () => {
    const skipped = plugin("feed", "aggregator", { skip: () => "no key" });
    const result = await runSources([skipped, plugin("board", "board")], { board: {} }, transport);
    expect(result.sources[0]).toMatchObject({ state: "skipped", note: "no key", jobs: 0 });
  });
});
