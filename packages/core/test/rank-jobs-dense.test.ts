import { describe, expect, it } from "vitest";
import {
  fakeAiProvider,
  JobRadarError,
  memoryVectorStore,
  providerEmbedder,
  rankJobs,
  RANK_STAGES,
  type AiCallRecord,
  type ChunkingOptions,
  type Embedder,
  type EmbeddingCacheTelemetry,
  type ProfileMaster,
  type ProfileVariant,
  type RankableJob,
  type VectorStore,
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

const master: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };

const variant: ProfileVariant = {
  id: "test-variant",
  label: "Test",
  targetRole: "Backend Engineer",
  rolePresets: [],
  skillWeights: [],
  conditions: {},
  factIds: [],
};

const VOCABULARY = ["backend", "engineer", "cook", "soup"];

/** A fake embedding model: one dimension per vocabulary word, counting its occurrences. Records every text it embeds. */
function countingEmbedder(model = "fake-counts-v1"): Embedder & { texts: string[]; calls: number } {
  const embedder = {
    model,
    texts: [] as string[],
    calls: 0,
    async embed(texts: readonly string[]): Promise<number[][]> {
      embedder.calls += 1;
      embedder.texts.push(...texts);
      return texts.map((text) => {
        const words = text.toLowerCase().split(/[^a-z]+/);
        return VOCABULARY.map((word) => words.filter((candidate) => candidate === word).length);
      });
    },
  };
  return embedder;
}

const dense = (embedder: Embedder, more: { approve?: (texts: readonly string[]) => Promise<boolean>; telemetry?: EmbeddingCacheTelemetry; store?: VectorStore; chunking?: ChunkingOptions; bestChunks?: number } = {}) => ({ embedder, queryBuilder: "target-role" as const, master, ...more });

const ids = (result: Awaited<ReturnType<typeof rankJobs>>): string[] => result.jobs.map((entry) => entry.job.id);

describe("rankJobs: the dense stage", () => {
  it("is followed only by the fusion and reranking stages and does not run without options.dense", async () => {
    expect(RANK_STAGES.slice(-3)).toEqual(["dense", "fused", "reranked"]);
    const result = await rankJobs([job("t1", "Cook"), job("t2", "Backend Engineer")], variant);
    expect(ids(result)).toEqual(["t1", "t2"]);
    expect(result.jobs[0]?.dense).toBeUndefined();
    expect(result.stages.find((stage) => stage.stage === "dense")).toMatchObject({ stage: "dense", ran: false, received: 2, kept: 2 });
    expect(result.stages.find((stage) => stage.stage === "dense")?.embedded).toBeUndefined();
  });

  it("ranks by the cosine similarity to the query, best first, with hand-computed scores", async () => {
    // The query "Backend Engineer" is [1, 1, 0, 0]. A job's text is its title, a line break and its description.
    const jobs = [job("t1", "Cook", "soup"), job("t2", "Backend Engineer"), job("t3", "Backend", "soup")];
    const result = await rankJobs(jobs, variant, { dense: dense(countingEmbedder()) });
    expect(ids(result)).toEqual(["t2", "t3", "t1"]);
    expect(result.jobs.map((entry) => entry.dense?.rank)).toEqual([1, 2, 3]);
    // t2 = [1,1,0,0] -> 1. t3 = [1,0,0,1] -> 1/sqrt(2) * 1/... = 1 / (sqrt(2) * sqrt(2)) = 0.5. t1 = [0,0,1,1] -> 0.
    expect(result.jobs.map((entry) => entry.dense?.score)).toEqual([expect.closeTo(1, 12), expect.closeTo(0.5, 12), expect.closeTo(0, 12)]);
    expect(result.stages.find((stage) => stage.stage === "dense")).toMatchObject({ stage: "dense", ran: true, received: 3, kept: 3, dropped: [] });
  });

  it("keeps jobs with equal scores in the order they came in", async () => {
    const jobs = [job("t1", "Cook"), job("t2", "Soup"), job("t3", "Backend Engineer"), job("t4", "Backend Engineer")];
    const result = await rankJobs(jobs, variant, { dense: dense(countingEmbedder()) });
    expect(ids(result)).toEqual(["t3", "t4", "t1", "t2"]);
  });

  it("scores a posting from the mean of its best chunks", async () => {
    const chunking = { size: 2, overlap: 0 };
    // The text "Cook\nsoup backend engineer" has the chunks "Cook soup" (0) and "backend engineer" (1).
    const jobs = [job("long", "Cook", "soup backend engineer")];
    const one = await rankJobs(jobs, variant, { dense: dense(countingEmbedder(), { chunking, bestChunks: 1 }) });
    const two = await rankJobs(jobs, variant, { dense: dense(countingEmbedder(), { chunking, bestChunks: 2 }) });
    expect(one.jobs[0]?.dense).toMatchObject({ score: expect.closeTo(1, 12), chunks: 2 });
    expect(two.jobs[0]?.dense?.score).toBeCloseTo(0.5, 12);
  });

  it("ranks a posting that has neither title nor text after every other posting", async () => {
    const result = await rankJobs([job("t1", ""), job("t2", "Cook")], variant, { dense: dense(countingEmbedder()) });
    expect(ids(result)).toEqual(["t2", "t1"]);
    expect(result.jobs[1]?.dense).toEqual({ rank: 2, score: 0, chunks: 0 });
  });

  it("works without a job in the corpus", async () => {
    const embedder = countingEmbedder();
    const result = await rankJobs([], variant, { dense: dense(embedder) });
    expect(result.jobs).toEqual([]);
    expect(result.stages.find((stage) => stage.stage === "dense")).toMatchObject({ ran: true, received: 0, kept: 0 });
  });

  it("only embeds what the hard filters kept, and orders by the dense score after the lexical stage", async () => {
    const strict: ProfileVariant = { ...variant, conditions: { workModels: ["on-site"] } };
    const jobs = [job("t1", "Cook"), job("t2", "Backend Engineer")];
    const embedder = countingEmbedder();
    const result = await rankJobs(jobs, strict, { dense: dense(embedder) });
    expect(result.stages[0]?.dropped).toHaveLength(2);
    expect(result.jobs).toEqual([]);
    expect(embedder.texts).toEqual(["Backend Engineer"]);

    const both = await rankJobs([job("t1", "Cook backend"), job("t2", "Backend Engineer")], variant, { bm25: { queryBuilder: "target-role", master }, dense: dense(countingEmbedder()) });
    expect(ids(both)).toEqual(["t2", "t1"]);
    expect(both.jobs[0]?.lexical).toBeDefined();
    expect(both.jobs[0]?.dense?.rank).toBe(1);
  });

  it("does not run when it is switched off", async () => {
    const embedder = countingEmbedder();
    const result = await rankJobs([job("t1", "Cook"), job("t2", "Backend Engineer")], variant, { dense: dense(embedder), stages: { dense: false } });
    expect(ids(result)).toEqual(["t1", "t2"]);
    expect(embedder.calls).toBe(0);
    expect(result.stages.find((stage) => stage.stage === "dense")?.ran).toBe(false);
  });

  it("fails with INVALID_CONFIG for a bad chunking or number of best chunks, whatever the stages do", async () => {
    for (const bad of [{ chunking: { size: 0, overlap: 0 } }, { chunking: { size: 3, overlap: 3 } }, { bestChunks: 0 }]) {
      await expect(rankJobs([job("t1", "Cook")], variant, { dense: dense(countingEmbedder(), bad), stages: { dense: false } })).rejects.toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
    }
  });

  it("fails with UNEXPECTED_RESPONSE when the model does not return one vector per text", async () => {
    const broken: Embedder = { model: "broken", embed: async (texts) => texts.slice(1).map(() => [1, 0]) };
    await expect(rankJobs([job("t1", "Cook")], variant, { dense: dense(broken) })).rejects.toThrow(expect.objectContaining({ code: "UNEXPECTED_RESPONSE" }));
    const uneven: Embedder = { model: "uneven", embed: async (texts) => texts.map((_, index) => (index === 0 ? [1, 0] : [1])) };
    await expect(rankJobs([job("t1", "Cook")], variant, { dense: dense(uneven) })).rejects.toThrow(JobRadarError);
  });

  it("embeds through an AI provider's embedding operation", async () => {
    // The query first, then the chunks in the order of the jobs.
    const { provider, requests } = fakeAiProvider({ embeddings: [{ vectors: [[1, 1], [0, 1], [1, 1]] }] });
    const result = await rankJobs([job("t1", "Cook"), job("t2", "Backend Engineer")], variant, { dense: dense(providerEmbedder(provider, "fake-embed")) });
    expect(requests).toEqual([{ model: "fake-embed", texts: ["Backend Engineer", "Cook", "Backend Engineer"] }]);
    expect(ids(result)).toEqual(["t2", "t1"]);
    expect(result.jobs.map((entry) => entry.dense?.score)).toEqual([expect.closeTo(1, 12), expect.closeTo(Math.SQRT1_2, 12)]);
  });
});

describe("rankJobs: the vector cache of the dense stage", () => {
  const jobs = (): RankableJob[] => [job("t1", "Cook", "soup"), job("t2", "Backend Engineer"), job("t3", "Backend", "soup")];

  it("calls the model zero times for a second run over unchanged postings and ranks the same", async () => {
    const store = memoryVectorStore();
    const embedder = countingEmbedder();
    const first = await rankJobs(jobs(), variant, { dense: dense(embedder, { store }) });
    expect(embedder.calls).toBeGreaterThan(0);
    expect(first.stages.find((stage) => stage.stage === "dense")?.embedded).toBe(4);
    const callsAfterFirst = embedder.calls;
    const second = await rankJobs(jobs(), variant, { dense: dense(embedder, { store }) });
    expect(embedder.calls).toBe(callsAfterFirst);
    expect(second.stages.find((stage) => stage.stage === "dense")?.embedded).toBe(0);
    expect(second.jobs).toEqual(first.jobs);
  });

  it("does not share vectors between calls without a store", async () => {
    const embedder = countingEmbedder();
    await rankJobs(jobs(), variant, { dense: dense(embedder) });
    const calls = embedder.calls;
    await rankJobs(jobs(), variant, { dense: dense(embedder) });
    expect(embedder.calls).toBe(calls * 2);
  });

  it("embeds only the posting whose text changed", async () => {
    const store = memoryVectorStore();
    const embedder = countingEmbedder();
    await rankJobs(jobs(), variant, { dense: dense(embedder, { store }) });
    embedder.texts.length = 0;
    const changed = jobs().map((entry) => (entry.id === "t3" ? { ...entry, descriptionText: "engineer" } : entry));
    const result = await rankJobs(changed, variant, { dense: dense(embedder, { store }) });
    expect(embedder.texts).toEqual(["Backend engineer"]);
    expect(result.stages.find((stage) => stage.stage === "dense")?.embedded).toBe(1);
  });

  it("computes everything again for another model, another chunking, and the query again for another query", async () => {
    const store = memoryVectorStore();
    await rankJobs(jobs(), variant, { dense: dense(countingEmbedder(), { store }) });

    const otherModel = countingEmbedder("fake-counts-v2");
    await rankJobs(jobs(), variant, { dense: dense(otherModel, { store }) });
    expect(otherModel.texts).toHaveLength(4);

    const sameModel = countingEmbedder();
    await rankJobs(jobs(), variant, { dense: dense(sameModel, { store, chunking: { size: 1, overlap: 0 } }) });
    // The query is cached by model and text, not by chunking: only the 6 one-word chunks of the 3 postings are embedded.
    expect(sameModel.texts).toEqual(["Cook", "soup", "Backend", "Engineer", "Backend", "soup"]);

    const otherQuery = countingEmbedder();
    await rankJobs(jobs(), { ...variant, targetRole: "Cook" }, { dense: dense(otherQuery, { store }) });
    expect(otherQuery.texts).toEqual(["Cook"]);
  });

  it("is not fooled by vectors of other postings in the store", async () => {
    const store = memoryVectorStore();
    const embedder = countingEmbedder();
    await rankJobs([job("other", "Backend Engineer", "backend engineer")], variant, { dense: dense(embedder, { store }) });
    const result = await rankJobs([job("t1", "Cook")], variant, { dense: dense(embedder, { store }) });
    expect(result.jobs[0]?.dense).toMatchObject({ rank: 1, chunks: 1 });
    expect(result.jobs[0]?.dense?.score).toBeCloseTo(0, 12);
  });
});

describe("rankJobs: approving the embedding calls", () => {
  const jobs = (): RankableJob[] => [job("t1", "Cook", "soup"), job("t2", "Backend Engineer"), job("t3", "Backend", "soup")];

  it("asks once with the query and the chunks the store lacks, and embeds them when approved", async () => {
    const asked: (readonly string[])[] = [];
    const embedder = countingEmbedder();
    const result = await rankJobs(jobs(), variant, { dense: dense(embedder, { approve: async (texts) => (asked.push(texts), true) }) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toHaveLength(4);
    expect(embedder.texts).toHaveLength(4);
    expect(result.stages.find((stage) => stage.stage === "dense")).toMatchObject({ ran: true, embedded: 4 });
    expect(result.stages.find((stage) => stage.stage === "dense")?.declined).toBeUndefined();
  });

  it("embeds nothing and keeps the order when declined, and says so in the report", async () => {
    const embedder = countingEmbedder();
    const result = await rankJobs(jobs(), variant, { dense: dense(embedder, { approve: async () => false }), bm25: { master, queryBuilder: "target-role" } });
    expect(embedder.calls).toBe(0);
    const report = result.stages.find((stage) => stage.stage === "dense");
    expect(report).toMatchObject({ declined: true, embedded: 0 });
    expect(result.jobs.every((entry) => entry.dense === undefined)).toBe(true);
    expect(ids(result)).toEqual(ids(await rankJobs(jobs(), variant, { bm25: { master, queryBuilder: "target-role" } })));
  });

  it("does not ask when the store holds every vector", async () => {
    const store = memoryVectorStore();
    await rankJobs(jobs(), variant, { dense: dense(countingEmbedder(), { store }) });
    let asked = 0;
    const embedder = countingEmbedder();
    await rankJobs(jobs(), variant, { dense: dense(embedder, { store, approve: async () => (asked++, false) }) });
    expect(asked).toBe(0);
    expect(embedder.calls).toBe(0);
  });

  it("asks only for the texts that changed", async () => {
    const store = memoryVectorStore();
    await rankJobs(jobs(), variant, { dense: dense(countingEmbedder(), { store }) });
    const asked: (readonly string[])[] = [];
    const changed = [job("t1", "Cook", "soup"), job("t2", "Backend Engineer", "backend"), job("t3", "Backend", "soup")];
    await rankJobs(changed, variant, { dense: dense(countingEmbedder(), { store, approve: async (texts) => (asked.push(texts), true) }) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toHaveLength(1);
  });
});

describe("rankJobs: telemetry of the vector cache", () => {
  it("reports the vectors a store already holds as cache hits of the embedding task with zero cost, and none for a first run", async () => {
    const store = memoryVectorStore();
    const records: AiCallRecord[] = [];
    const telemetry = { sink: { record: (call: AiCallRecord) => void records.push(call) }, provider: "provider-one", model: "embed-one" };
    const jobs = [job("t1", "Cook", "soup"), job("t2", "Backend Engineer")];

    await rankJobs(jobs, variant, { dense: dense(countingEmbedder(), { store, telemetry }) });
    expect(records).toEqual([]);
    const embedder = countingEmbedder();
    await rankJobs(jobs, variant, { dense: dense(embedder, { store, telemetry }) });

    expect(embedder.calls).toBe(0);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "provider-one", operation: "embeddings", model: "embed-one", task: "embedding", cacheHit: true, cost: { status: "estimated", usd: 0 }, latencyMs: 0 });
    expect(records[0]).not.toHaveProperty("promptVersion");
  });

  it("reports only the vectors it held when part of the texts is new", async () => {
    const store = memoryVectorStore();
    const records: AiCallRecord[] = [];
    const telemetry = { sink: { record: (call: AiCallRecord) => void records.push(call) }, provider: "provider-one", model: "embed-one" };
    await rankJobs([job("t1", "Cook")], variant, { dense: dense(countingEmbedder(), { store, telemetry }) });
    await rankJobs([job("t1", "Cook"), job("t2", "Soup")], variant, { dense: dense(countingEmbedder(), { store, telemetry }) });
    expect(records).toHaveLength(1);
  });
});
