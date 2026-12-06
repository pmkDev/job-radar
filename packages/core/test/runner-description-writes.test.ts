import { describe, expect, it } from "vitest";
import {
  jobSummary,
  memoryCacheStore,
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
