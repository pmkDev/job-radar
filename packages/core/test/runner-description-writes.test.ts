import { describe, expect, it } from "vitest";
import {
  jobSummary,
  loadDescriptionWith,
  memoryCacheStore,
  REGIONS,
  runSources,
  type CacheStore,
  type SourcePlugin,
  type TransportResponse,
} from "@job-radar/core";

const ENTRIES = 300;

/** A store that remembers which description entries were written. */
function recordingStore() {
  const inner = memoryCacheStore();
  const descriptionWrites: string[] = [];
  const store: CacheStore = {
    ...inner,
    set: async (key, value) => {
      if (key.includes('"description"')) descriptionWrites.push(key);
      await inner.set(key, value);
    },
  };
  return { store, descriptionWrites };
}

/**
 * An invented aggregator whose listing holds the full text of every entry (like a large job feed):
 * `{ jobs: { id, title, text }[] }`. Only entries titled "Keep ..." pass `keep`.
 */
function feedPlugin(overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id: "feed",
    label: "Feed",
    kind: "aggregator",
    site: "https://example.test",
    format: "json",
    official: true,
    terms: { url: "https://example.test/terms" },
    credentials: [],
    requests: () => [{ url: "https://example.test/feed", label: "feed" }],
    parse: (body) => ({
      jobs: (body as { jobs: { id: string; title: string }[] }).jobs.map(({ id, title }) =>
        jobSummary({ source: "feed", nativeId: id, company: "Acme", title, url: `https://example.test/feed/${id}` }),
      ),
    }),
    keep: (job) => job.title.startsWith("Keep"),
    parseDescription: (body, summary) =>
      (body as { jobs: { id: string; text: string }[] }).jobs.find(({ id }) => `feed:${id}` === summary.id)?.text,
    ...overrides,
  };
}

function feed(titleOf: (index: number) => string): TransportResponse {
  const jobs = Array.from({ length: ENTRIES }, (_, index) => ({ id: String(index), title: titleOf(index), text: `Text ${index}` }));
  const text = JSON.stringify({ jobs });
  return { status: 200, text, headers: {}, bytes: text.length };
}

const keepEvery100th = (index: number) => (index % 100 === 0 ? `Keep ${index}` : `Skip ${index}`);

describe("runSources writes description entries", () => {
  it("only for the jobs of the result, not for every parsed entry of a large feed", async () => {
    const { store, descriptionWrites } = recordingStore();

    const result = await runSources([feedPlugin()], {}, async () => feed(keepEvery100th), {
      cache: { store, now: () => 0 },
      roles: false,
    });

    expect(result.jobs).toHaveLength(3);
    expect(descriptionWrites).toHaveLength(3);
  });

  it("not for jobs the source's skip, the age, region or role filter removes", async () => {
    const { store, descriptionWrites } = recordingStore();
    const plugin = feedPlugin({ keep: () => true });

    const result = await runSources([plugin], {}, async () => feed((index) => (index === 0 ? "Software Engineer" : `Florist ${index}`)), {
      cache: { store, now: () => 0 },
    });

    expect(result.jobs.map((job) => job.title)).toEqual(["Software Engineer"]);
    expect(descriptionWrites).toHaveLength(1);
  });

  it("not for jobs that dedupe removes", async () => {
    const { store, descriptionWrites } = recordingStore();
    const company = jobSummary({ source: "board", nativeId: "1", company: "Acme", title: "Keep 0", url: "https://example.test/board/1" });
    const board: SourcePlugin = {
      ...feedPlugin(),
      id: "board",
      label: "Board",
      kind: "board",
      requests: () => [{ url: "https://example.test/board", label: "board" }],
      parse: () => ({ jobs: [company] }),
      keep: () => true,
      parseDescription: () => "Board text",
    };

    const transport = async (request: { url: string }) =>
      request.url.endsWith("/board") ? { status: 200, text: "{}", headers: {}, bytes: 2 } : feed(keepEvery100th);
    const result = await runSources([board, feedPlugin()], {}, transport, { cache: { store, now: () => 0 }, roles: false });

    // The feed's "Keep 0" is the same posting as the board's, so only the board's copy is kept.
    expect(result.jobs.map((job) => job.id)).toEqual(["board:1", "feed:100", "feed:200"]);
    expect(descriptionWrites).toHaveLength(3);
  });
});

describe("opening the text of a job whose entry a cached listing never wrote", () => {
  // Filter A keeps "Keep 0"; filter B (a different role of the same feed) also keeps "Keep 7".
  const bothTitles = (index: number) => (index === 0 ? "Keep 0" : index === 7 ? "Keep 7" : `Skip ${index}`);
  const plugin = (keepOnly: string) => feedPlugin({ keep: (job) => job.title === keepOnly });

  async function twoRuns(mode?: "cached") {
    const { store, descriptionWrites } = recordingStore();
    const requests: string[] = [];
    const transport = async (request: { url: string }) => {
      requests.push(request.url);
      return feed(bothTitles);
    };
    const cache = { store, now: () => 0 };
    const runA = await runSources([plugin("Keep 0")], {}, transport, { cache, roles: false });
    const runB = await runSources([plugin("Keep 7")], {}, transport, { cache, roles: false });
    const job = runB.jobs[0]!;
    const open = () =>
      loadDescriptionWith(job, { plugins: [plugin("Keep 7")], transport, cache: { ...cache, ...(mode ? { mode } : {}) } });
    return { runA, runB, requests, descriptionWrites, open };
  }

  it("costs no request when the filter changes, one listing request on opening, none on opening again", async () => {
    const { runA, runB, requests, open } = await twoRuns();

    expect(runA.jobs.map((job) => job.id)).toEqual(["feed:0"]);
    expect(runB.jobs.map((job) => job.id)).toEqual(["feed:7"]);
    expect(requests).toHaveLength(1);

    expect(await open()).toBe("Text 7");
    expect(requests).toHaveLength(2);
    expect(await open()).toBe("Text 7");
    expect(requests).toHaveLength(2);
  });

  it("reports NOT_CACHED without a request in mode cached", async () => {
    const { requests, open } = await twoRuns("cached");

    const error = await open().catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "NOT_CACHED" });
    expect(requests).toHaveLength(1);
  });

  it("does not rewrite existing entries", async () => {
    const { descriptionWrites, open } = await twoRuns();
    expect(descriptionWrites).toEqual(["feed:0"].map((id) => expect.stringContaining(id)));

    await open();

    // Only the opened job gets an entry; the one from run 1 stays as it was.
    expect(descriptionWrites).toHaveLength(2);
    expect(descriptionWrites[1]).toContain("feed:7");
  });

  it("reports the posting as gone when the reloaded listing no longer has it", async () => {
    const { store } = recordingStore();
    const cache = { store, now: () => 0 };
    let gone = false;
    const transport = async () => feed(gone ? () => "Skip" : bothTitles);
    const runB = await runSources([plugin("Keep 7")], {}, transport, { cache, roles: false });
    gone = true;
    const missing = { ...runB.jobs[0]!, id: "feed:9999" };

    const error = await loadDescriptionWith(missing, { plugins: [plugin("Keep 7")], transport, cache }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "POSTING_NOT_FOUND" });
  });
});

describe("reloading a listing when a text is opened", () => {
  const bothTitles = (index: number) => (index === 0 ? "Keep 0" : index === 7 ? "Keep 7" : `Skip ${index}`);
  // An invented source that narrows its request by region, like a feed with a geo parameter.
  const geoPlugin = (keepOnly: string) =>
    feedPlugin({
      keep: (job) => job.title === keepOnly,
      parse: (body) => ({
        jobs: (body as { jobs: { id: string; title: string }[] }).jobs.map(({ id, title }) =>
          jobSummary({ source: "feed", nativeId: id, company: "Acme", title, url: `https://example.test/feed/${id}`, locations: [region.places[0]!] }),
        ),
      }),
      requests: ({ region }) => [{ url: `https://example.test/feed?geo=${region?.id ?? "all"}`, label: "feed" }],
    });
  const region = REGIONS[0]!;

  async function runsInRegion() {
    const requests: string[] = [];
    const transport = async (request: { url: string }) => {
      requests.push(request.url);
      return feed(bothTitles);
    };
    const cache = { store: memoryCacheStore(), now: () => 0 };
    await runSources([geoPlugin("Keep 0")], {}, transport, { cache, roles: false, region });
    const runB = await runSources([geoPlugin("Keep 7")], {}, transport, { cache, roles: false, region });
    return { requests, transport, cache, job: runB.jobs[0]! };
  }

  it("sends the request the run sent when it is given the run's region", async () => {
    const { requests, transport, cache, job } = await runsInRegion();

    const text = await loadDescriptionWith(job, { plugins: [geoPlugin("Keep 7")], transport, cache, region });

    expect(text).toBe("Text 7");
    expect(requests).toEqual([`https://example.test/feed?geo=${region.id}`, `https://example.test/feed?geo=${region.id}`]);
  });

  it("asks without a region when none is given", async () => {
    const { requests, transport, cache, job } = await runsInRegion();

    await loadDescriptionWith(job, { plugins: [geoPlugin("Keep 7")], transport, cache });

    expect(requests.at(-1)).toBe("https://example.test/feed?geo=all");
  });

  it("makes no request and gives the skip reason for a source that needs a key it was not given", async () => {
    const needsKey = (keepOnly: string) =>
      feedPlugin({ keep: (job) => job.title === keepOnly, skip: (config) => (config.credentials?.["key"] ? undefined : "no key") });
    const requests: string[] = [];
    const transport = async (request: { url: string }) => {
      requests.push(request.url);
      return feed(bothTitles);
    };
    const cache = { store: memoryCacheStore(), now: () => 0 };
    const config = { feed: { credentials: { key: "invented-key" } } };
    await runSources([needsKey("Keep 7")], config, transport, { cache, roles: false });
    const job = (await runSources([needsKey("Keep 7")], config, transport, { cache, roles: false })).jobs[0]!;
    const before = requests.length;
    const cold = { store: memoryCacheStore(), now: () => 0 };

    const error = await loadDescriptionWith(job, { plugins: [needsKey("Keep 7")], transport, cache: cold }).catch((e: unknown) => e);
    const withKey = await loadDescriptionWith(job, { plugins: [needsKey("Keep 7")], transport, cache: cold, config });

    expect(error).toMatchObject({ code: "INVALID_CONFIG", message: "no key" });
    expect(requests.length).toBe(before + 1);
    expect(withKey).toBe("Text 7");
  });
});
