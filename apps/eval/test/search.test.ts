import { describe, expect, it } from "vitest";
import { JobRadarError, type Label, type LabelDataset, type Rating } from "@job-radar/core";
import { loadDataset } from "../src/dataset-files.js";
import { evaluateDataset } from "../src/evaluate.js";
import { enumerateCandidates, SEARCH_SPACES, searchAndMeasure, searchOnSplit, searchParameters } from "../src/search.js";
import { splitDataset } from "../src/split.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const bm25Space = SEARCH_SPACES.bm25;

describe("searchParameters", () => {
  it("picks the candidate with the best mean nDCG on the training set it is given", async () => {
    const { train } = splitDataset(golden.dataset);
    const outcome = await searchParameters(train, golden.profile, { stage: "bm25" });
    expect(outcome.candidates).toBe(enumerateCandidates(bm25Space).length);
    for (const candidate of enumerateCandidates(bm25Space)) {
      const result = await evaluateDataset(train, golden.profile, { stage: "bm25", ...bm25Space.optionsOf(candidate) });
      expect(result.mean.ndcg ?? 0).toBeLessThanOrEqual(outcome.objective + 1e-9);
    }
    expect(outcome.train.mean.ndcg).toBe(outcome.objective);
    expect(enumerateCandidates(bm25Space)).toContainEqual(outcome.chosen);
  });

  it("covers k1, b and the query builder of BM25", () => {
    expect(bm25Space.dimensions.map((dimension) => dimension.name)).toEqual(["k1", "b", "queryBuilder"]);
    expect(enumerateCandidates(bm25Space)[0]).toEqual({ k1: 0.6, b: 0.25, queryBuilder: "target-role" });
    expect(SEARCH_SPACES["hard-filters+bm25"].dimensions.map((dimension) => dimension.name)).toEqual(["k1", "b", "queryBuilder"]);
  });

  it("refuses a training set in which nothing is rated above 0", async () => {
    const labels = golden.dataset.labels.map((label): Label => ({ ...label, rating: 0 }));
    await expect(searchParameters({ ...golden.dataset, labels }, golden.profile, { stage: "bm25" })).rejects.toThrow(JobRadarError);
  });
});

describe("searchAndMeasure", () => {
  it("never reads the test labels when it picks the parameters", async () => {
    const split = splitDataset(golden.dataset);
    // Same training set, but every test rating inverted (3 becomes 0, 2 becomes 1) and the test texts replaced.
    const poisoned: LabelDataset = {
      ...split.test,
      labels: split.test.labels.map((label): Label => ({ ...label, rating: (3 - label.rating) as Rating, snapshot: { ...label.snapshot, title: "Gardener", text: "Plants and lawns." } })),
    };
    const honest = await searchOnSplit(split, golden.profile, { stage: "bm25" });
    const other = await searchOnSplit({ train: split.train, test: poisoned }, golden.profile, { stage: "bm25" });
    expect(other.chosen).toEqual(honest.chosen);
    expect(other.train).toEqual(honest.train);
    expect(other.candidates).toBe(honest.candidates);
    expect(other.test).not.toEqual(honest.test);
  });

  it("is deterministic and runs within the CI time budget on the golden dataset", async () => {
    const started = performance.now();
    const first = await searchAndMeasure(golden.dataset, golden.profile, { stage: "bm25" });
    const elapsed = performance.now() - started;
    const second = await searchAndMeasure(golden.dataset, golden.profile, { stage: "bm25" });
    expect(second).toEqual(first);
    expect(elapsed).toBeLessThan(15_000);
  });

  it("measures the test set with the chosen parameters and keeps the split sizes", async () => {
    const run = await searchAndMeasure(golden.dataset, golden.profile, { stage: "bm25" });
    expect(run.trainLabels + run.testLabels).toBe(golden.dataset.labels.length);
    expect(run.test.bm25).toEqual({ k1: run.chosen["k1"], b: run.chosen["b"] });
    expect(run.test.queryBuilder).toBe(run.chosen["queryBuilder"]);
    expect(run.train.bm25).toEqual(run.test.bm25);
    expect(run.test.variants.map((variant) => variant.postings).reduce((sum, count) => sum + count, 0)).toBe(run.testLabels);
  });

  it("refuses a dataset too small for a test set", async () => {
    const [first] = golden.dataset.labels;
    if (first === undefined) throw new Error("the golden dataset has no label");
    await expect(searchAndMeasure({ ...golden.dataset, labels: [first] }, golden.profile, { stage: "bm25" })).rejects.toThrow(/too small/);
  });
});

describe("the search on the dense stage", () => {
  const denseSpace = SEARCH_SPACES.dense;

  it("has the chunk size, the overlap, the best chunks and the query builder in its space", () => {
    expect(denseSpace.dimensions.map((dimension) => dimension.name)).toEqual(["chunkSize", "chunkOverlap", "bestChunks", "queryBuilder"]);
    expect(SEARCH_SPACES["hard-filters+dense"]).toBe(denseSpace);
    expect(denseSpace.dimensions[0]?.values.length).toBeGreaterThan(1);
    for (const candidate of enumerateCandidates(denseSpace)) {
      const { dense } = denseSpace.optionsOf(candidate);
      expect(dense?.chunking?.overlap).toBeLessThan(dense?.chunking?.size ?? 0);
    }
  });

  it("picks a candidate of the grid on the training set, measures it on the test set and is deterministic", async () => {
    const first = await searchAndMeasure(golden.dataset, golden.profile, { stage: "dense" });
    const second = await searchAndMeasure(golden.dataset, golden.profile, { stage: "dense" });
    expect(second).toEqual(first);
    expect(first.candidates).toBe(enumerateCandidates(denseSpace).length);
    expect(enumerateCandidates(denseSpace)).toContainEqual(first.chosen);
    expect(first.test.dense).toMatchObject({ chunkSize: first.chosen["chunkSize"], chunkOverlap: first.chosen["chunkOverlap"], bestChunks: first.chosen["bestChunks"] });
    expect(first.train.dense).toEqual(first.test.dense);
  });

  it("uses the embedding model it is given", async () => {
    const run = await searchAndMeasure(golden.dataset, golden.profile, { stage: "dense", embedder: { model: "other-model", embed: async (texts) => texts.map((text) => [text.length, 1]) } });
    expect(run.test.dense?.embeddingModel).toBe("other-model");
  });
});

describe("the reranked search space", () => {
  it("is the fused one: the fake reranker has nothing to tune", () => {
    expect(SEARCH_SPACES.reranked).toBe(SEARCH_SPACES.fused);
    expect(SEARCH_SPACES["hard-filters+reranked"]).toBe(SEARCH_SPACES.fused);
  });
});

describe("the fused search space", () => {
  const fusedSpace = SEARCH_SPACES.fused;

  it("covers the fusion constant and the query builder, for both fused stages", () => {
    expect(fusedSpace.dimensions.map((dimension) => dimension.name)).toEqual(["fusionConstant", "queryBuilder"]);
    expect(SEARCH_SPACES["hard-filters+fused"]).toBe(fusedSpace);
    expect(fusedSpace.optionsOf({ fusionConstant: 30, queryBuilder: "target-role" })).toEqual({ fusion: { constant: 30 }, queryBuilder: "target-role" });
  });

  it("picks a candidate of the grid on the training set and records the chosen constant in both measurements", async () => {
    const run = await searchAndMeasure(golden.dataset, golden.profile, { stage: "fused" });
    expect(run.candidates).toBe(enumerateCandidates(fusedSpace).length);
    expect(enumerateCandidates(fusedSpace)).toContainEqual(run.chosen);
    expect(run.test.fusion).toEqual({ constant: run.chosen["fusionConstant"] });
    expect(run.train.fusion).toEqual(run.test.fusion);
  });
});
