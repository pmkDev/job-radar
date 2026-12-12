import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadDataset } from "../src/dataset-files.js";
import { DEFAULT_KS, evaluateDataset, METRIC_NAMES } from "../src/evaluate.js";
import { GOLDEN_DENSE_THRESHOLDS, GOLDEN_FUSED_THRESHOLDS, GOLDEN_RERANKED_THRESHOLDS, GOLDEN_THRESHOLDS } from "../src/eval.js";
import { parseThresholdsText, thresholdFailures, thresholdsApply } from "../src/thresholds.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const thresholds = parseThresholdsText(readFileSync(GOLDEN_THRESHOLDS, "utf8"));

describe("BM25 on the invented golden dataset", () => {
  it("keeps every metric of every variant at or above the committed threshold", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    expect(thresholdsApply(thresholds, result)).toBe(true);
    expect(thresholdFailures(result, thresholds)).toEqual([]);
  });

  it("has a threshold for every variant of the profile and every metric", () => {
    expect(Object.keys(thresholds.minimums).sort()).toEqual(golden.profile.variants.map((variant) => variant.id).sort());
    for (const minimum of Object.values(thresholds.minimums)) expect(Object.keys(minimum).sort()).toEqual([...METRIC_NAMES].sort());
    expect(thresholds.ks).toEqual(DEFAULT_KS);
  });

  it("fails when a metric drops below its threshold", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    const first = result.variants[0];
    if (first === undefined) throw new Error("the golden dataset rates no variant");
    const dropped = { ...result, variants: [{ ...first, metrics: { ...first.metrics, ndcg: 0.1 } }, ...result.variants.slice(1)] };
    expect(thresholdFailures(dropped, thresholds)).toEqual([expect.stringContaining(`${first.variantId}: ndcg 0.1000 is below the threshold`)]);
  });

  it("fails for a variant without thresholds and for thresholds without a variant", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    const [first] = Object.keys(thresholds.minimums);
    const { [first ?? ""]: _removed, ...rest } = thresholds.minimums;
    expect(thresholdFailures(result, { ...thresholds, minimums: rest })).toEqual([`${first}: no thresholds for this variant`]);
    const extra = { ...thresholds, minimums: { ...thresholds.minimums, "other-variant": thresholds.minimums[first ?? ""]! } };
    expect(thresholdFailures(result, extra)).toEqual(["other-variant: thresholds exist but the dataset does not rate this variant"]);
  });

  it("measures the success target on the golden dataset, and the hard filters change the ranking", async () => {
    const bm25 = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    const filtered = await evaluateDataset(golden.dataset, golden.profile, { stage: "hard-filters+bm25" });
    expect(bm25.variants.every((variant) => variant.postings === 114)).toBe(true);
    expect(filtered.variants.map((variant) => variant.metrics)).not.toEqual(bm25.variants.map((variant) => variant.metrics));
    expect(thresholdsApply(thresholds, filtered)).toBe(false);
  });
});

describe("the dense stage on the invented golden dataset", () => {
  const denseThresholds = parseThresholdsText(readFileSync(GOLDEN_DENSE_THRESHOLDS, "utf8"));

  it("keeps every metric of every variant at or above the committed threshold, with the fake hashing model", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "dense" });
    expect(result.dense).toMatchObject({ embeddingModel: "fake-hashing-v1", chunkSize: 120, chunkOverlap: 20, bestChunks: 2 });
    expect(thresholdsApply(denseThresholds, result)).toBe(true);
    expect(thresholdFailures(result, denseThresholds)).toEqual([]);
  });

  it("has a threshold for every variant of the profile and every metric, and does not apply to BM25", async () => {
    expect(Object.keys(denseThresholds.minimums).sort()).toEqual(golden.profile.variants.map((variant) => variant.id).sort());
    for (const minimum of Object.values(denseThresholds.minimums)) expect(Object.keys(minimum).sort()).toEqual([...METRIC_NAMES].sort());
    expect(denseThresholds.stage).toBe("dense");
    const bm25 = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    expect(thresholdsApply(denseThresholds, bm25)).toBe(false);
  });

  it("ranks differently from BM25, and the hard filters change the dense ranking", async () => {
    const dense = await evaluateDataset(golden.dataset, golden.profile, { stage: "dense" });
    const bm25 = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    const filtered = await evaluateDataset(golden.dataset, golden.profile, { stage: "hard-filters+dense" });
    expect(dense.variants.map((variant) => variant.metrics)).not.toEqual(bm25.variants.map((variant) => variant.metrics));
    expect(filtered.variants.map((variant) => variant.metrics)).not.toEqual(dense.variants.map((variant) => variant.metrics));
  });
});

describe("the fused stage on the invented golden dataset", () => {
  const fusedThresholds = parseThresholdsText(readFileSync(GOLDEN_FUSED_THRESHOLDS, "utf8"));

  it("keeps every fused metric of every variant at or above the committed threshold", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "fused" });
    expect(result.fusion).toEqual({ constant: 60 });
    expect(thresholdsApply(fusedThresholds, result)).toBe(true);
    expect(thresholdFailures(result, fusedThresholds)).toEqual([]);
  });

  it("has a threshold for every variant of the profile and every metric, and does not apply to BM25 or dense", async () => {
    expect(Object.keys(fusedThresholds.minimums).sort()).toEqual(golden.profile.variants.map((variant) => variant.id).sort());
    for (const minimum of Object.values(fusedThresholds.minimums)) expect(Object.keys(minimum).sort()).toEqual([...METRIC_NAMES].sort());
    expect(fusedThresholds.stage).toBe("fused");
    for (const stage of ["bm25", "dense"] as const) expect(thresholdsApply(fusedThresholds, await evaluateDataset(golden.dataset, golden.profile, { stage }))).toBe(false);
  });

  it("measures BM25 and dense on the same run exactly as their own stages do, and fusion adds to both on the golden dataset", async () => {
    const fused = await evaluateDataset(golden.dataset, golden.profile, { stage: "fused" });
    const bm25 = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    const dense = await evaluateDataset(golden.dataset, golden.profile, { stage: "dense" });
    const [fromBm25, fromDense, fromFusion] = fused.rankings ?? [];
    expect(fromBm25?.ranking).toBe("bm25");
    expect(fromBm25?.variants).toEqual(bm25.variants);
    expect(fromDense?.variants).toEqual(dense.variants);
    expect(fromFusion?.variants).toEqual(fused.variants);
    expect(fromFusion?.mean.ndcg ?? 0).toBeGreaterThan(Math.max(bm25.mean.ndcg ?? 0, dense.mean.ndcg ?? 0));
  });
});

describe("the reranked stage on the invented golden dataset", () => {
  const rerankedThresholds = parseThresholdsText(readFileSync(GOLDEN_RERANKED_THRESHOLDS, "utf8"));

  it("keeps every reranked metric of every variant at or above the committed threshold, with the fake reranker", async () => {
    const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "reranked" });
    expect(result.reranking).toEqual({ promptVersion: "reranking@1", model: "fake-reranker-v1", sent: 200, batches: 20, failedBatches: 0, repairedBatches: 0 });
    expect(thresholdsApply(rerankedThresholds, result)).toBe(true);
    expect(thresholdFailures(result, rerankedThresholds)).toEqual([]);
  });

  it("has a threshold for every variant of the profile and every metric, and does not apply to the fused stage", async () => {
    expect(Object.keys(rerankedThresholds.minimums).sort()).toEqual(golden.profile.variants.map((variant) => variant.id).sort());
    for (const minimum of Object.values(rerankedThresholds.minimums)) expect(Object.keys(minimum).sort()).toEqual([...METRIC_NAMES].sort());
    expect(rerankedThresholds.stage).toBe("reranked");
    expect(thresholdsApply(rerankedThresholds, await evaluateDataset(golden.dataset, golden.profile, { stage: "fused" }))).toBe(false);
  });

  it("measures the three rankings it builds on exactly as the fused stage does, and reranking adds to the fusion", async () => {
    const reranked = await evaluateDataset(golden.dataset, golden.profile, { stage: "reranked" });
    const fused = await evaluateDataset(golden.dataset, golden.profile, { stage: "fused" });
    const [bm25, dense, fusion, rerank] = reranked.rankings ?? [];
    expect(reranked.rankings?.map(({ ranking }) => ranking)).toEqual(["bm25", "dense", "fused", "reranked"]);
    expect(bm25?.variants).toEqual(fused.rankings?.[0]?.variants);
    expect(dense?.variants).toEqual(fused.rankings?.[1]?.variants);
    expect(fusion?.variants).toEqual(fused.variants);
    expect(rerank?.variants).toEqual(reranked.variants);
    expect(rerank?.mean.ndcg ?? 0).toBeGreaterThan(fusion?.mean.ndcg ?? 1);
  });
});

describe("thresholds file", () => {
  it.each([
    ["not JSON", "{", /not valid JSON/],
    ["an unknown stage", '{"stage":"x","ks":{},"minimums":{}}', /stage/],
    ["a missing K", '{"stage":"bm25","ks":{"recall":100},"minimums":{}}', /ks\.precision/],
    ["a minimum above 1", '{"stage":"bm25","ks":{"recall":1,"precision":1,"ndcg":1},"minimums":{"v":{"recall":2,"precision":0,"ndcg":0,"mrr":0}}}', /minimums\.v\.recall/],
  ])("refuses %s", (_label, text, message) => {
    expect(() => parseThresholdsText(text)).toThrow(message);
  });
});
