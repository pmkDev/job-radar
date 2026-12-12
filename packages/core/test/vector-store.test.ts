import { describe, expect, it } from "vitest";
import { chunkVectorKey, cosineSimilarity, DEFAULT_CHUNKING, JobRadarError, memoryVectorStore, queryVectorKey, scoreFromChunks, textHash } from "@job-radar/core";

describe("cosineSimilarity", () => {
  it("matches hand-computed values", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 12);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 12);
    expect(cosineSimilarity([1, 0], [-2, 0])).toBeCloseTo(-1, 12);
    expect(cosineSimilarity([1, 0], [1, 1])).toBeCloseTo(Math.SQRT1_2, 12);
    // (1*4 + 2*5 + 3*6) / (sqrt(14) * sqrt(77)) = 32 / sqrt(1078)
    expect(cosineSimilarity([1, 2, 3], [4, 5, 6])).toBeCloseTo(32 / Math.sqrt(1078), 12);
  });

  it("does not depend on the length of the vectors", () => {
    expect(cosineSimilarity([3, 4], [30, 40])).toBeCloseTo(1, 12);
  });

  it("is 0 for a vector without direction and refuses vectors of different lengths", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
    expect(cosineSimilarity([1, 1], [0, 0])).toBe(0);
    expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow(JobRadarError);
  });
});

describe("memoryVectorStore", () => {
  const filled = async () => {
    const store = memoryVectorStore();
    await store.put([
      { key: "a", vector: [1, 0] },
      { key: "b", vector: [1, 1] },
      { key: "c", vector: [0, 1] },
      { key: "d", vector: [2, 0] },
      { key: "e", vector: [-1, 0] },
    ]);
    return store;
  };

  it("ranks by cosine similarity and breaks ties by key", async () => {
    const store = await filled();
    const hits = await store.search([1, 0], { among: ["e", "d", "c", "b", "a"] });
    expect(hits.map((hit) => hit.key)).toEqual(["a", "d", "b", "c", "e"]);
    expect(hits.map((hit) => Number(hit.score.toFixed(6)))).toEqual([1, 1, 0.707107, 0, -1]);
  });

  it("returns the same order whatever order the keys are given in", async () => {
    const store = await filled();
    const forward = await store.search([1, 0], { among: ["a", "b", "c", "d", "e"] });
    const backward = await store.search([1, 0], { among: ["e", "d", "c", "b", "a"] });
    expect(backward).toEqual(forward);
  });

  it("searches only the given keys, skips unknown ones and honours the limit", async () => {
    const store = await filled();
    expect((await store.search([1, 0], { among: ["c", "b", "missing"] })).map((hit) => hit.key)).toEqual(["b", "c"]);
    expect((await store.search([1, 0], { among: ["a", "b", "c", "d"], limit: 2 })).map((hit) => hit.key)).toEqual(["a", "d"]);
    expect(await store.search([1, 0], { among: [] })).toEqual([]);
    await expect(store.search([1, 0], { among: ["a"], limit: 0 })).rejects.toThrow(JobRadarError);
  });

  it("deletes by key and ignores a key it does not hold", async () => {
    const store = await filled();
    await store.delete(["a", "missing"]);
    expect(await store.get(["a", "b"])).toEqual([undefined, [1, 1]]);
  });

  it("returns what was stored per key, replaces a key and does not share the stored array", async () => {
    const store = memoryVectorStore();
    const vector = [1, 2];
    await store.put([{ key: "k", vector }]);
    vector[0] = 99;
    expect(await store.get(["k", "none"])).toEqual([[1, 2], undefined]);
    await store.put([{ key: "k", vector: [5, 6] }]);
    expect(await store.get(["k"])).toEqual([[5, 6]]);
  });
});

describe("scoreFromChunks", () => {
  it("is the mean of the best chunks, or of all when there are fewer", () => {
    expect(scoreFromChunks([0.1, 0.9, 0.5], 1)).toBeCloseTo(0.9, 12);
    expect(scoreFromChunks([0.1, 0.9, 0.5], 2)).toBeCloseTo(0.7, 12);
    expect(scoreFromChunks([0.4], 3)).toBeCloseTo(0.4, 12);
    expect(scoreFromChunks([], 2)).toBe(0);
  });
});

describe("vector cache keys", () => {
  const base = { postingId: "p1", textHash: textHash("Backend Engineer, Rust"), model: "embed-a", chunking: { size: 50, overlap: 10 }, index: 0 };

  it("gives the same key for the same input", () => {
    expect(chunkVectorKey({ ...base })).toBe(chunkVectorKey({ ...base, chunking: { ...base.chunking } }));
    expect(queryVectorKey("rust", "embed-a")).toBe(queryVectorKey("rust", "embed-a"));
  });

  it("changes the key when the posting, the text, the model, the chunking or the position changes", () => {
    const key = chunkVectorKey(base);
    const changed = [
      { ...base, postingId: "p2" },
      { ...base, textHash: textHash("Backend Engineer, Rust.") },
      { ...base, model: "embed-b" },
      { ...base, chunking: { size: 60, overlap: 10 } },
      { ...base, chunking: { size: 50, overlap: 0 } },
      { ...base, index: 1 },
      { ...base, postingId: "p", model: "1:embed-a" },
    ].map(chunkVectorKey);
    expect(new Set([key, ...changed]).size).toBe(changed.length + 1);
    expect(chunkVectorKey({ ...base, chunking: DEFAULT_CHUNKING })).not.toBe(key);
  });

  it("changes the query key with the text and the model", () => {
    const keys = [queryVectorKey("rust", "embed-a"), queryVectorKey("rust!", "embed-a"), queryVectorKey("rust", "embed-b")];
    expect(new Set(keys).size).toBe(3);
  });

  it("hashes texts that differ in one character, in order or in length differently", () => {
    const hashes = ["", "a", "b", "ab", "ba", "aa", "Backend", "backend"].map(textHash);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(textHash("ab")).toMatch(/^[0-9a-f]{16}$/);
  });
});
