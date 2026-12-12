import { describe, expect, it } from "vitest";
import {
  cachedRerankOf,
  defaultAiTaskSettings,
  fakeAiProvider,
  labelOfScore,
  memoryRerankCache,
  planRerankRun,
  rankJobs,
  rerankCacheKey,
  rerankTextHash,
  type ProfileVariant,
  type RankableJob,
  type RerankCache,
  type RerankCacheKeyInput,
} from "@job-radar/core";

/** Invented data only. */
const job = (id: string, title: string, descriptionText?: string): RankableJob => ({
  id,
  source: "fakeboard",
  company: "Quillfeather Example GmbH",
  title,
  locations: ["Berlin"],
  workModel: "remote",
  remote: true,
  url: `https://fakeboard.invalid/${id}`,
  ...(descriptionText === undefined ? {} : { descriptionText }),
});

const variant: ProfileVariant = {
  id: "test-variant",
  label: "Test",
  targetRole: "Backend Engineer",
  rolePresets: [],
  skillWeights: [{ skill: "Rust", weight: 5 }],
  conditions: {},
  factIds: [],
};

const jobs = ["p1", "p2", "p3", "p4"].map((id) => job(id, `Role ${id}`, `Text of ${id}`));

const answer = (...scores: number[]): string => JSON.stringify({ results: scores.map((score, index) => ({ posting: index + 1, score, label: labelOfScore(score) })) });

const reranker = (structured: string[], model = "reranker-model-1") => {
  const fake = fakeAiProvider({ structured });
  return { fake, reranker: { provider: fake.provider, model } };
};

describe("rerankCacheKey", () => {
  const base: RerankCacheKeyInput = { postingId: "p1", textHash: "abc", profileVersion: 1, variantId: "v1", promptVersion: "reranking@1", model: "m1" };

  it("is the same for the same input", () => {
    expect(rerankCacheKey({ ...base })).toBe(rerankCacheKey(base));
  });

  it.each<[string, Partial<RerankCacheKeyInput>]>([
    ["the posting id", { postingId: "p2" }],
    ["the text hash", { textHash: "abd" }],
    ["the profile version", { profileVersion: 2 }],
    ["the variant", { variantId: "v2" }],
    ["the prompt version", { promptVersion: "reranking@2" }],
    ["the model", { model: "m2" }],
  ])("changes with %s", (_name, change) => {
    expect(rerankCacheKey({ ...base, ...change })).not.toBe(rerankCacheKey(base));
  });

  it("does not let neighbouring parts run together", () => {
    expect(rerankCacheKey({ ...base, postingId: "p1|", variantId: "v1" })).not.toBe(rerankCacheKey({ ...base, postingId: "p1", variantId: "|v1" }));
    expect(rerankCacheKey({ ...base, variantId: "a", model: "bc" })).not.toBe(rerankCacheKey({ ...base, variantId: "ab", model: "c" }));
  });

  it("hashes what the reranker sees of a posting: another text gives another hash", () => {
    expect(rerankTextHash(job("p1", "Role", "Text"))).toBe(rerankTextHash(job("p1", "Role", "Text")));
    expect(rerankTextHash(job("p1", "Role", "Text"))).not.toBe(rerankTextHash(job("p1", "Role", "Other text")));
    expect(rerankTextHash(job("p1", "Role"))).not.toBe(rerankTextHash(job("p1", "Role", "Text")));
  });
});

describe("cachedRerankOf", () => {
  it("accepts a result and rejects a damaged one", () => {
    expect(cachedRerankOf({ score: 80, label: "strong" })).toEqual({ score: 80, label: "strong" });
    for (const damaged of [undefined, null, "x", {}, { score: 80 }, { score: 80, label: "weak" }, { score: 80.5, label: "strong" }, { score: 101, label: "strong" }, { score: "80", label: "strong" }]) {
      expect(cachedRerankOf(damaged)).toBeUndefined();
    }
  });
});

describe("the reranking stage with a cache", () => {
  it("sends nothing on a second run with unchanged inputs and gives the same result", async () => {
    const store = memoryRerankCache();
    const first = reranker([answer(20, 90, 55, 70)]);
    const run1 = await rankJobs(jobs, variant, { rerank: { reranker: first.reranker, cache: { store, profileVersion: 1 } } });
    expect(first.fake.requests).toHaveLength(1);
    expect(run1.reranking).toMatchObject({ sent: 4, cached: 0 });

    const second = reranker([]);
    const run2 = await rankJobs(jobs, variant, { rerank: { reranker: second.reranker, cache: { store, profileVersion: 1 } } });
    expect(second.fake.requests).toEqual([]);
    expect(run2.reranking).toMatchObject({ reranker: true, sent: 0, cached: 4, batches: 0, failedBatches: 0 });
    expect(run2.jobs.map((entry) => [entry.job.id, entry.match])).toEqual(run1.jobs.map((entry) => [entry.job.id, entry.match]));
    expect(run2.jobs.every((entry) => entry.match?.source === "reranker")).toBe(true);
  });

  it("scores only the changed posting again", async () => {
    const store = memoryRerankCache();
    await rankJobs(jobs, variant, { rerank: { reranker: reranker([answer(20, 90, 55, 70)]).reranker, cache: { store, profileVersion: 1 } } });

    const changed = jobs.map((entry) => (entry.id === "p3" ? job("p3", "Role p3", "A rewritten text of p3") : entry));
    const next = reranker([answer(95)]);
    const result = await rankJobs(changed, variant, { rerank: { reranker: next.reranker, cache: { store, profileVersion: 1 } } });
    expect(next.fake.requests).toHaveLength(1);
    const [request] = next.fake.requests as readonly { prompt: string }[];
    expect(request?.prompt).toContain("A rewritten text of p3");
    expect(request?.prompt.match(/^\[\d+\]$/gm)).toEqual(["[1]"]);
    expect(result.reranking).toMatchObject({ sent: 1, cached: 3 });
    expect(result.jobs.map((entry) => [entry.job.id, entry.match?.score])).toEqual([["p3", 95], ["p2", 90], ["p4", 70], ["p1", 20]]);
  });

  it("scores every posting again when the profile version is raised, or the model or the variant changes", async () => {
    const store = memoryRerankCache();
    await rankJobs(jobs, variant, { rerank: { reranker: reranker([answer(20, 90, 55, 70)]).reranker, cache: { store, profileVersion: 1 } } });

    const raised = reranker([answer(1, 2, 3, 4)]);
    const result = await rankJobs(jobs, variant, { rerank: { reranker: raised.reranker, cache: { store, profileVersion: 2 } } });
    expect(result.reranking).toMatchObject({ sent: 4, cached: 0 });
    expect(raised.fake.requests).toHaveLength(1);

    const otherModel = reranker([answer(1, 2, 3, 4)], "reranker-model-2");
    await rankJobs(jobs, variant, { rerank: { reranker: otherModel.reranker, cache: { store, profileVersion: 1 } } });
    expect(otherModel.fake.requests).toHaveLength(1);

    const otherVariant = reranker([answer(1, 2, 3, 4)]);
    await rankJobs(jobs, { ...variant, id: "other-variant" }, { rerank: { reranker: otherVariant.reranker, cache: { store, profileVersion: 1 } } });
    expect(otherVariant.fake.requests).toHaveLength(1);
  });

  it("caches only what the reranker answered: a failed batch is sent again next time", async () => {
    const store = memoryRerankCache();
    const failing = reranker(["not json", "still not json"]);
    const first = await rankJobs(jobs, variant, { rerank: { reranker: failing.reranker, cache: { store, profileVersion: 1 } } });
    expect(first.reranking).toMatchObject({ failedBatches: 1 });

    const again = reranker([answer(20, 90, 55, 70)]);
    const second = await rankJobs(jobs, variant, { rerank: { reranker: again.reranker, cache: { store, profileVersion: 1 } } });
    expect(again.fake.requests).toHaveLength(1);
    expect(second.reranking).toMatchObject({ sent: 4, cached: 0, failedBatches: 0 });
  });

  it("does not send the cached postings of the top again when the top is wider next time", async () => {
    const store = memoryRerankCache();
    await rankJobs(jobs, variant, { rerank: { reranker: reranker([answer(10, 90)]).reranker, top: 2, cache: { store, profileVersion: 1 } } });
    const wider = reranker([answer(60, 30)]);
    const result = await rankJobs(jobs, variant, { rerank: { reranker: wider.reranker, top: 4, cache: { store, profileVersion: 1 } } });
    expect(result.reranking).toMatchObject({ sent: 2, cached: 2 });
    expect((wider.fake.requests[0] as { prompt: string }).prompt).toContain("Text of p3");
    expect((wider.fake.requests[0] as { prompt: string }).prompt).not.toContain("Text of p1");
  });

  it("carries on without the cache when it fails, and says so", async () => {
    const broken: RerankCache = {
      get: () => Promise.reject(new Error("blocked")),
      put: () => Promise.reject(new Error("full")),
    };
    const fake = reranker([answer(20, 90, 55, 70)]);
    const result = await rankJobs(jobs, variant, { rerank: { reranker: fake.reranker, cache: { store: broken, profileVersion: 1 } } });
    expect(result.reranking).toMatchObject({ sent: 4, cached: 0, failedBatches: 0, cacheFailed: true });
    expect(result.jobs[0]?.match).toEqual({ score: 90, label: "strong", source: "reranker" });
  });

  it("treats a damaged cache entry as missing", async () => {
    const damaged: RerankCache = { get: async (keys) => keys.map(() => ({ score: 500, label: "strong" }) as never), put: async () => undefined };
    const fake = reranker([answer(20, 90, 55, 70)]);
    const result = await rankJobs(jobs, variant, { rerank: { reranker: fake.reranker, cache: { store: damaged, profileVersion: 1 } } });
    expect(result.reranking).toMatchObject({ sent: 4, cached: 0 });
  });
});

describe("a declined cost estimate", () => {
  it("sends nothing, reads no cache, uses the fallback rule and says why", async () => {
    const store = memoryRerankCache();
    await rankJobs(jobs, variant, { rerank: { reranker: reranker([answer(20, 90, 55, 70)]).reranker, cache: { store, profileVersion: 1 } } });

    const declined = reranker([]);
    const result = await rankJobs(jobs, variant, { rerank: { reranker: declined.reranker, declined: true, cache: { store, profileVersion: 1 } } });
    expect(declined.fake.requests).toEqual([]);
    expect(result.reranking).toEqual({ reranker: false, reason: "declined", sent: 0, cached: 0, batches: 0, failedBatches: 0, repairedBatches: 0 });
    expect(result.jobs.map((entry) => [entry.job.id, entry.match?.source])).toEqual(jobs.map((entry) => [entry.id, "fallback-rule"]));
  });
});

describe("planRerankRun", () => {
  const setting = defaultAiTaskSettings().reranking;
  const many = Array.from({ length: 30 }, (_, index) => job(`q${index + 1}`, `Role q${index + 1}`, `Text of q${index + 1}`));

  it("covers all postings of the top without a cache", async () => {
    const { plan, cached, uncached } = await planRerankRun(setting, many, variant);
    expect(cached).toBe(0);
    expect(uncached).toBe(30);
    expect(plan).toMatchObject({ status: "within-limit", estimate: { calls: 3 } });
  });

  it("covers only the postings the cache holds no result for", async () => {
    const store = memoryRerankCache();
    const scores = (count: number): string => answer(...Array(count).fill(50));
    await rankJobs(many.slice(0, 20), variant, { rerank: { reranker: reranker([scores(10), scores(10)]).reranker, cache: { store, profileVersion: 1 } } });
    const options = { reranker: reranker([]).reranker, cache: { store, profileVersion: 1 } };

    const partly = await planRerankRun(setting, many, variant, options);
    expect(partly).toMatchObject({ cached: 20, uncached: 10 });
    expect(partly.plan).toMatchObject({ estimate: { calls: 1 } });

    const raised = await planRerankRun(setting, many, variant, { ...options, cache: { store, profileVersion: 2 } });
    expect(raised).toMatchObject({ cached: 0, uncached: 30 });

    const all = await planRerankRun(setting, many.slice(0, 20), variant, options);
    expect(all).toMatchObject({ cached: 20, uncached: 0, plan: { status: "within-limit", estimate: { calls: 0, costUsd: 0 } } });
  });

  it("needs confirmation above the limit only for what is uncached", async () => {
    const store = memoryRerankCache();
    const tight = { ...setting, costLimitUsd: 0.0001 };
    const options = { reranker: reranker([]).reranker, cache: { store, profileVersion: 1 } };
    expect((await planRerankRun(tight, many, variant, options)).plan).toMatchObject({ status: "needs-confirmation" });
    await rankJobs(many, variant, { rerank: { reranker: reranker([answer(...Array(10).fill(50)), answer(...Array(10).fill(50)), answer(...Array(10).fill(50))]).reranker, cache: { store, profileVersion: 1 } } });
    expect((await planRerankRun(tight, many, variant, options)).plan).toMatchObject({ status: "within-limit" });
  });

  it("counts a cache that cannot be read as empty", async () => {
    const broken: RerankCache = { get: () => Promise.reject(new Error("blocked")), put: async () => undefined };
    expect(await planRerankRun(setting, many, variant, { cache: { store: broken, profileVersion: 1 } })).toMatchObject({ cached: 0, uncached: 30 });
  });
});
