import { describe, expect, it } from "vitest";
import {
  computeShortlist,
  DEFAULT_SHORTLIST_SIZE,
  fakeAiProvider,
  JobRadarError,
  labelOfScore,
  memoryDocumentStore,
  memoryRerankCache,
  memoryVectorStore,
  RANK_STAGES,
  shortlistStoreOn,
  type Embedder,
  type ProfileMaster,
  type ProfileVariant,
  type RankableJob,
  type RankStage,
  type Shortlist,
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

const master: ProfileMaster = { positions: [], skills: [{ id: "skill-1", name: "Rust", years: 4 }], languages: [], education: [], certifications: [], contact: [] };

const variant: ProfileVariant = {
  id: "backend",
  label: "Backend",
  targetRole: "Backend Engineer",
  rolePresets: [],
  skillWeights: [{ skill: "Rust", weight: 5 }],
  conditions: {},
  factIds: ["skill-1"],
};

const VOCABULARY = ["backend", "engineer", "cook", "soup"];

function countingEmbedder(): Embedder & { calls: number } {
  const embedder = {
    model: "fake-counts-v1",
    calls: 0,
    async embed(texts: readonly string[]): Promise<number[][]> {
      embedder.calls += 1;
      return texts.map((text) => {
        const words = text.toLowerCase().split(/[^a-z]+/);
        return VOCABULARY.map((word) => words.filter((candidate) => candidate === word).length);
      });
    },
  };
  return embedder;
}

const answer = (...scores: number[]): string => JSON.stringify({ results: scores.map((score, index) => ({ posting: index + 1, score, label: labelOfScore(score) })) });

const jobs = [
  job("p1", "Line Cook", "Cook soup for the canteen"),
  job("p2", "Backend Engineer", "Backend engineer for the platform team"),
  job("p3", "Backend Engineer Rust", "Engineer for the backend, Rust"),
];

const now = () => Date.UTC(2026, 11, 13, 9, 30);

describe("computeShortlist", () => {
  it("runs the stages in the specified order and reports each of them", async () => {
    const events: string[] = [];
    const fake = fakeAiProvider({ structured: [answer(10, 95, 80)] });
    await computeShortlist(jobs, variant, {
      profileVersion: 3,
      now,
      bm25: { master },
      dense: { embedder: countingEmbedder(), master },
      fusion: {},
      rerank: { reranker: { provider: fake.provider, model: "reranker-model-1" }, master },
      fullText: { load: async () => "loaded text" },
      onStage: (event) => events.push(`${event.stage}:${event.status}`),
    });
    expect(events).toEqual(RANK_STAGES.flatMap((stage: RankStage) => [`${stage}:started`, `${stage}:finished`]));
  });

  it("keeps the BM25 and dense ranks of the fusion on each entry, and reads them again from the store", async () => {
    const shortlist = await computeShortlist(jobs, variant, { profileVersion: 3, now, bm25: { master }, dense: { embedder: countingEmbedder(), master }, fusion: {}, rerank: {} });
    for (const entry of shortlist.entries) expect(entry.lexicalRank).toBeGreaterThanOrEqual(1);
    expect(shortlist.entries.map(({ denseRank }) => denseRank).sort()).toEqual([1, 2, 3]);
    const store = shortlistStoreOn(memoryDocumentStore());
    await store.put(shortlist);
    expect(await store.get("backend")).toEqual(shortlist);
    const withoutFusion = await computeShortlist(jobs, variant, { profileVersion: 3, now, bm25: { master }, rerank: {} });
    for (const entry of withoutFusion.entries) expect(entry).not.toHaveProperty("lexicalRank");
  });

  it("lists the best score first with a label, from the reranker", async () => {
    // The answers follow the ranking the stages before made: p3, p2, p1.
    const fake = fakeAiProvider({ structured: [answer(80, 95, 10)] });
    const shortlist = await computeShortlist(jobs, variant, { profileVersion: 3, now, bm25: { master }, fusion: {}, rerank: { reranker: { provider: fake.provider, model: "reranker-model-1" }, master } });
    expect(shortlist.entries.map(({ postingId, score, label, source }) => ({ postingId, score, label, source }))).toEqual([
      { postingId: "p2", score: 95, label: "strong", source: "reranker" },
      { postingId: "p3", score: 80, label: "strong", source: "reranker" },
      { postingId: "p1", score: 10, label: "weak", source: "reranker" },
    ]);
    expect(shortlist).toMatchObject({ variantId: "backend", profileVersion: 3, considered: 3, passedFilters: 3, reranker: true, failedBatches: 0, computedAt: "2026-12-13T09:30:00.000Z" });
  });

  it("keeps the conditions that stayed unknown on the entry, through the store, and still reads an entry without them", async () => {
    const salaried = { ...variant, conditions: { minimumSalary: { amount: 80000, currency: "EUR", period: "year" as const } } };
    const withPay: RankableJob = { ...job("p4", "Backend Engineer", "Backend engineer"), compensation: "EUR 90,000 per year" };
    const shortlist = await computeShortlist([withPay, job("p5", "Backend Engineer", "Backend engineer")], salaried, { profileVersion: 1, now, bm25: { master } });
    expect(shortlist.entries.map(({ postingId, unknownConditions }) => [postingId, unknownConditions])).toEqual([
      ["p4", undefined],
      ["p5", ["minimum-salary"]],
    ]);
    const store = shortlistStoreOn(memoryDocumentStore());
    await store.put(shortlist);
    expect(await store.get(variant.id)).toEqual(shortlist);
    const { entries } = shortlist;
    const old = { ...shortlist, entries: entries.map(({ unknownConditions: _unknown, ...entry }) => entry) };
    const oldStore = shortlistStoreOn(memoryDocumentStore());
    await oldStore.put(old);
    expect((await oldStore.get(variant.id))?.entries.every((entry) => entry.unknownConditions === undefined)).toBe(true);
    await expect(oldStore.put({ ...shortlist, entries: [{ ...entries[1]!, unknownConditions: ["mood" as never] }] })).rejects.toBeInstanceOf(JobRadarError);
  });

  it("records that the embeddings were declined and keeps it through the store", async () => {
    const embedder: Embedder = { model: "fake-model", embed: async () => { throw new Error("must not be called"); } };
    const shortlist = await computeShortlist(jobs, variant, { profileVersion: 1, now, bm25: { master }, dense: { embedder, master, approve: async () => false }, fusion: {} });
    expect(shortlist.embeddingDeclined).toBe(true);
    const store = shortlistStoreOn(memoryDocumentStore());
    await store.put(shortlist);
    expect((await store.get(variant.id))?.embeddingDeclined).toBe(true);
    const plain = await computeShortlist(jobs, variant, { profileVersion: 1, now, bm25: { master } });
    expect(plain.embeddingDeclined).toBeUndefined();
  });

  it("scores from the rank and says so when no reranker is given", async () => {
    const shortlist = await computeShortlist(jobs, variant, { profileVersion: 1, now, bm25: { master } });
    expect(shortlist.reranker).toBe(false);
    expect(shortlist.noRerankerReason).toBe("no-reranker");
    expect(shortlist.entries.every(({ source }) => source === "fallback-rule")).toBe(true);
    const scores = shortlist.entries.map(({ score }) => score);
    expect(scores).toEqual([...scores].sort((a, z) => z - a));
    expect(shortlist.entries[0]?.score).toBe(100);
  });

  it("keeps only the top `size` entries, 50 by default", async () => {
    expect(DEFAULT_SHORTLIST_SIZE).toBe(50);
    const many = Array.from({ length: 60 }, (_, index) => job(`q${index + 1}`, `Role ${index + 1}`, `Text ${index + 1}`));
    expect((await computeShortlist(many, variant, { profileVersion: 1, now })).entries).toHaveLength(50);
    expect((await computeShortlist(many, variant, { profileVersion: 1, now, size: 5 })).entries).toHaveLength(5);
    await expect(computeShortlist(many, variant, { profileVersion: 1, size: 0 })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("keeps a posting beyond the text-load limit on the list with the note, not hidden", async () => {
    const bare = [job("a1", "Backend Engineer"), job("a2", "Backend Engineer Rust"), job("a3", "Cook")];
    const shortlist = await computeShortlist(bare, variant, { profileVersion: 1, now, bm25: { master }, fullText: { load: async () => "Backend engineer text", maxLoads: 1 } });
    expect(shortlist.entries).toHaveLength(3);
    expect(shortlist.entries.filter(({ textMissing }) => textMissing === "over-limit").map(({ postingId }) => postingId).sort()).toEqual(["a2", "a3"]);
    expect(shortlist.entries.find(({ postingId }) => postingId === "a1")?.textMissing).toBeUndefined();
  });

  it("drops the postings the hard filters remove and counts them", async () => {
    const onsite: RankableJob = { ...job("x1", "Backend Engineer", "text"), workModel: "on-site", remote: false, locations: ["Munich"] };
    const strict: ProfileVariant = { ...variant, conditions: { workModels: ["remote"] } };
    const shortlist = await computeShortlist([onsite, ...jobs], strict, { profileVersion: 1, now });
    expect(shortlist.considered).toBe(4);
    expect(shortlist.passedFilters).toBe(3);
    expect(shortlist.entries.map(({ postingId }) => postingId)).not.toContain("x1");
  });

  it("recomputes only new or changed postings on a later run, from the caches", async () => {
    const embedder = countingEmbedder();
    const store = memoryVectorStore();
    const cache = { store: memoryRerankCache(), profileVersion: 1 };
    const fake = fakeAiProvider({ structured: [answer(10, 95, 80), answer(70)] });
    const options = { profileVersion: 1, now, bm25: { master }, dense: { embedder, store, master }, fusion: {}, rerank: { reranker: { provider: fake.provider, model: "m" }, master, cache } };
    const first = await computeShortlist(jobs, variant, options);
    const embeddedAfterFirst = embedder.calls;
    const again = await computeShortlist(jobs, variant, options);
    expect(again.entries).toEqual(first.entries);
    expect(embedder.calls).toBe(embeddedAfterFirst);
    expect(fake.requests).toHaveLength(1);
    // One new posting: only it is sent to the reranker.
    const added = [...jobs, job("p4", "Backend Engineer Go", "Engineer for backend services")];
    const later = await computeShortlist(added, variant, options);
    expect(fake.requests).toHaveLength(2);
    expect(later.entries.find(({ postingId }) => postingId === "p4")?.score).toBe(70);
    expect(later.entries.find(({ postingId }) => postingId === "p2")?.score).toBe(95);
  });

  it("is cancelled by the signal and returns nothing", async () => {
    const controller = new AbortController();
    const fake = fakeAiProvider({ structured: [answer(10, 95, 80)] });
    const run = computeShortlist(jobs, variant, {
      profileVersion: 1,
      signal: controller.signal,
      bm25: { master },
      rerank: { reranker: { provider: fake.provider, model: "m" } },
      onStage: ({ stage, status }) => {
        if (stage === "bm25" && status === "finished") controller.abort();
      },
    });
    await expect(run).rejects.toMatchObject({ code: "CANCELLED" });
    expect(fake.requests).toEqual([]);
  });

  it("fails with the typed error of the stage that failed", async () => {
    const broken: Embedder = {
      model: "broken",
      embed: async () => {
        throw new JobRadarError("INVALID_CONFIG", "The browser model is not downloaded");
      },
    };
    await expect(computeShortlist(jobs, variant, { profileVersion: 1, dense: { embedder: broken, master } })).rejects.toMatchObject({ code: "INVALID_CONFIG", message: "The browser model is not downloaded" });
  });
});

describe("shortlistStoreOn", () => {
  const stored = async (): Promise<Shortlist> => computeShortlist(jobs, variant, { profileVersion: 2, now, bm25: { master } });

  it("keeps the last shortlist of each variant apart", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    const first = await stored();
    const other = { ...first, variantId: "data", entries: first.entries.slice(0, 1) };
    await store.put(first);
    await store.put(other);
    expect(await store.get("backend")).toEqual(first);
    expect(await store.get("data")).toEqual(other);
    expect(await store.get("none")).toBeUndefined();
  });

  it("replaces the earlier shortlist of the variant", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    const first = await stored();
    await store.put(first);
    await store.put({ ...first, entries: [] });
    expect((await store.get("backend"))?.entries).toEqual([]);
  });

  it("reads a damaged or foreign entry as none", async () => {
    const documents = memoryDocumentStore();
    const store = shortlistStoreOn(documents);
    await documents.put("backend", { schemaVersion: 1, nonsense: true });
    expect(await store.get("backend")).toBeUndefined();
    await documents.put("data", { ...(await stored()), variantId: "backend" });
    expect(await store.get("data")).toBeUndefined();
  });

  it("refuses to store something that is no shortlist", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    await expect(store.put({ ...(await stored()), entries: [{ postingId: "p" }] } as unknown as Shortlist)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});

describe("computeShortlist: asking before the reranking requests", () => {
  const reranker = (fake: ReturnType<typeof fakeAiProvider>) => ({ provider: fake.provider, model: "m" });

  it("asks with the postings that need a request, and sends them when approved", async () => {
    const fake = fakeAiProvider({ structured: [answer(60, 50, 40)] });
    const asked: string[][] = [];
    const shortlist = await computeShortlist(jobs, variant, { profileVersion: 1, now, rerank: { reranker: reranker(fake), approve: async (needed) => (asked.push(needed.map(({ id }) => id)), true) } });
    expect(asked).toEqual([["p1", "p2", "p3"]]);
    expect(shortlist.reranker).toBe(true);
  });

  it("scores from the rank and sends nothing when declined, even for postings the cache holds", async () => {
    const cache = { store: memoryRerankCache(), profileVersion: 1 };
    const first = fakeAiProvider({ structured: [answer(60, 50, 40)] });
    await computeShortlist(jobs, variant, { profileVersion: 1, now, rerank: { reranker: reranker(first), cache } });
    const fake = fakeAiProvider({ structured: [] });
    const added = [...jobs, job("p4", "Backend Engineer Go", "Engineer for backend services")];
    const shortlist = await computeShortlist(added, variant, { profileVersion: 1, now, rerank: { reranker: reranker(fake), cache, approve: async () => false } });
    expect(fake.requests).toEqual([]);
    expect(shortlist).toMatchObject({ reranker: false, noRerankerReason: "declined" });
    expect(shortlist.entries.every(({ source }) => source === "fallback-rule")).toBe(true);
  });

  it("does not ask when the cache holds every result", async () => {
    const cache = { store: memoryRerankCache(), profileVersion: 1 };
    const fake = fakeAiProvider({ structured: [answer(60, 50, 40)] });
    await computeShortlist(jobs, variant, { profileVersion: 1, now, rerank: { reranker: reranker(fake), cache } });
    let asked = 0;
    await computeShortlist(jobs, variant, { profileVersion: 1, now, rerank: { reranker: reranker(fake), cache, approve: async () => (asked += 1, true) } });
    expect(asked).toBe(0);
  });
});
