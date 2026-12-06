import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobSummary, runSources, type SourcePlugin, type Transport, type TransportRequest } from "@job-radar/core";
import { fileCacheStore } from "@job-radar/core/node";

/** An invented board source with one request that answers `{ titles: string[] }`. */
const plugin: SourcePlugin = {
  id: "example",
  label: "Example",
  kind: "board",
  site: "https://example.test",
  format: "json",
  official: true,
  terms: { url: "https://example.test/terms" },
  credentials: [],
  requests: () => [{ url: "https://example.test/alpha", label: "alpha" }],
  parse: (body) => ({
    jobs: (body as { titles: string[] }).titles.map((title) =>
      jobSummary({ source: "example", nativeId: title, company: "alpha", title, url: `https://example.test/${title}` }),
    ),
  }),
};

function servingBoard() {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const text = JSON.stringify({ titles: ["a1"] });
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, requests };
}

describe("file cache store", () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "job-radar-cache-"));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("keeps entries across store instances, as between two CLI runs", async () => {
    const { transport, requests } = servingBoard();
    const cacheDirectory = join(directory, "nested", "cache");

    await runSources([plugin], {}, transport, { cache: { store: fileCacheStore(cacheDirectory), now: () => 0 } });
    const second = await runSources([plugin], {}, transport, {
      cache: { store: fileCacheStore(cacheDirectory), now: () => 1 },
    });

    expect(requests).toHaveLength(1);
    expect(second.jobs.map((job) => job.title)).toEqual(["a1"]);
    expect(await readdir(cacheDirectory)).toEqual([expect.stringMatching(/^[0-9a-f]{64}\.json$/)]);
  });

  it("removes expired entries and leaves files that are not its own alone", async () => {
    const { transport } = servingBoard();
    const beta: SourcePlugin = { ...plugin, requests: () => [{ url: "https://example.test/beta", label: "beta" }] };
    const day = 24 * 3_600_000;
    await writeFile(join(directory, "notes.txt"), "mine");
    await writeFile(join(directory, `${"0".repeat(64)}.json.bak`), "mine too");

    await runSources([plugin], {}, transport, { cache: { store: fileCacheStore(directory), now: () => 0 } });
    const [alphaFile] = (await readdir(directory)).filter((name) => /^[0-9a-f]{64}\.json$/.test(name));
    await runSources([beta], {}, transport, { cache: { store: fileCacheStore(directory), now: () => 31 * day } });
    const names = await readdir(directory);

    expect(names).not.toContain(alphaFile);
    expect(names.filter((name) => /^[0-9a-f]{64}\.json$/.test(name))).toHaveLength(1);
    expect(names).toEqual(expect.arrayContaining(["notes.txt", `${"0".repeat(64)}.json.bak`]));
  });

  it("keeps caching when a file in the directory cannot be read while pruning", async () => {
    const { transport, requests } = servingBoard();
    await mkdir(join(directory, `${"a".repeat(64)}.json`));
    const cache = () => ({ store: fileCacheStore(directory), now: () => 0 });

    await runSources([plugin], {}, transport, { cache: cache() });
    await runSources([plugin], {}, transport, { cache: cache() });

    expect(requests).toHaveLength(1);
  });

  it("does not fail a run when the cache directory cannot be created", async () => {
    const blocked = join(directory, "a-file");
    await writeFile(blocked, "not a directory");
    const { transport } = servingBoard();

    const result = await runSources([plugin], {}, transport, { cache: { store: fileCacheStore(join(blocked, "cache")) } });

    expect(result.sources[0]).toMatchObject({ state: "ok", jobs: 1, errors: [] });
  });
});
