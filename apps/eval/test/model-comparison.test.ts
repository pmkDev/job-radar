import { describe, expect, it } from "vitest";
import { JobRadarError, summarizeAiCalls, textHash, type Embedder } from "@job-radar/core";
import { loadDataset } from "../src/dataset-files.js";
import { fakeHashingEmbedder } from "../src/fake-embedder.js";
import { compareEmbeddingModels, type ComparisonCandidate } from "../src/model-comparison.js";
import { buildComparisonRecord, comparedModelFileName, comparisonFileName } from "../src/model-comparison-record.js";
import { CHANGE_DEFAULT_HINT, formatComparisonReport } from "../src/model-comparison-report.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const date = new Date("2026-12-12T08:30:00.000Z");

/** A model that knows nothing about words: every text gets a vector from the hash of the whole text, so similarity is noise. */
function noiseEmbedder(model: string): Embedder {
  return {
    model,
    async embed(texts) {
      return texts.map((text) => {
        const vector = new Array<number>(64).fill(0);
        const hash = textHash(text);
        for (let index = 0; index < 8; index++) vector[Number.parseInt(hash.slice(index * 2, index * 2 + 2), 16) % 64] = 1;
        return vector;
      });
    },
  };
}

const candidate = (id: string, embedder: Embedder, revision = "0123456789abcdef0123456789abcdef01234567"): ComparisonCandidate => ({ id, label: id, revision, textPrefix: "", embedder });

describe("compareEmbeddingModels", () => {
  it("names the model with the higher test nDCG as the better one, and says the default changes when it is the other model", async () => {
    const comparison = await compareEmbeddingModels(
      golden.dataset,
      golden.profile,
      [candidate("Invented/noise", noiseEmbedder("noise-v1")), candidate("Invented/words", fakeHashingEmbedder())],
      { stage: "dense", defaultId: "Invented/noise" },
    );
    const [noise, words] = comparison.candidates;
    expect(words?.run.test.mean.ndcg).toBeGreaterThan(noise?.run.test.mean.ndcg ?? 1);
    expect(comparison).toMatchObject({ better: "Invented/words", basis: "mean nDCG on the test set", changesDefault: true, defaultId: "Invented/noise" });
    expect(comparison.candidates.map((entry) => entry.embeddingModel)).toEqual(["noise-v1", "fake-hashing-v1"]);
  });

  it("does not change the default when the default is the better model", async () => {
    const comparison = await compareEmbeddingModels(
      golden.dataset,
      golden.profile,
      [candidate("Invented/noise", noiseEmbedder("noise-v1")), candidate("Invented/words", fakeHashingEmbedder())],
      { stage: "dense", defaultId: "Invented/words" },
    );
    expect(comparison).toMatchObject({ better: "Invented/words", changesDefault: false });
  });

  it("keeps the default on a tie", async () => {
    const comparison = await compareEmbeddingModels(
      golden.dataset,
      golden.profile,
      [candidate("Invented/first", fakeHashingEmbedder()), candidate("Invented/second", fakeHashingEmbedder({ model: "fake-hashing-copy" }))],
      { stage: "dense", defaultId: "Invented/second" },
    );
    expect(comparison).toMatchObject({ basis: "tie", better: "Invented/second", changesDefault: false });
  });

  it("measures every model on the same split with its own parameter search, and each search reads the training labels only", async () => {
    const comparison = await compareEmbeddingModels(golden.dataset, golden.profile, [candidate("Invented/noise", noiseEmbedder("noise-v1")), candidate("Invented/words", fakeHashingEmbedder())], { stage: "dense", defaultId: "Invented/words" });
    const [a, b] = comparison.candidates.map((entry) => entry.run);
    expect(a?.trainLabels).toBe(b?.trainLabels);
    expect(a?.testLabels).toBe(b?.testLabels);
    expect((a?.trainLabels ?? 0) + (a?.testLabels ?? 0)).toBe(golden.dataset.labels.length);
    expect(a?.rule).toEqual(b?.rule);
    expect(a?.candidates).toBeGreaterThan(1);
  });

  it("needs two different models and a default among them", async () => {
    const one = [candidate("Invented/words", fakeHashingEmbedder())];
    await expect(compareEmbeddingModels(golden.dataset, golden.profile, one, { stage: "dense", defaultId: "Invented/words" })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    const same = [candidate("Invented/words", fakeHashingEmbedder()), candidate("Invented/words", fakeHashingEmbedder())];
    await expect(compareEmbeddingModels(golden.dataset, golden.profile, same, { stage: "dense", defaultId: "Invented/words" })).rejects.toBeInstanceOf(JobRadarError);
    const two = [candidate("Invented/a", fakeHashingEmbedder()), candidate("Invented/b", noiseEmbedder("noise-v1"))];
    await expect(compareEmbeddingModels(golden.dataset, golden.profile, two, { stage: "dense", defaultId: "Invented/other" })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});

describe("the comparison report and record", () => {
  const compare = () =>
    compareEmbeddingModels(
      golden.dataset,
      golden.profile,
      [candidate("Invented/noise", noiseEmbedder("noise-v1"), "aaaaaaaaaaaabbbbbbbbbbbbccccccccccccdddd"), candidate("Invented/words", fakeHashingEmbedder(), "1111111111112222222222223333333333334444")],
      { stage: "dense", defaultId: "Invented/noise" },
    );

  it("prints both models side by side with model, revision and date, and says what to change for the new default", async () => {
    const text = formatComparisonReport(await compare(), date);
    expect(text).toMatch(/model\s+revision\s+date\s+Recall@100\s+Precision@20\s+nDCG@20\s+MRR/);
    expect(text).toMatch(/Invented\/noise\s+aaaaaaaaaaaa\s+2026-12-12\s+\d\.\d{3}/);
    expect(text).toMatch(/Invented\/words\s+111111111111\s+2026-12-12\s+\d\.\d{3}/);
    expect(text).toContain("Result: Invented/words is better");
    expect(text).toContain(CHANGE_DEFAULT_HINT);
    expect(text).toContain("A small dataset decides little");
    for (const variant of golden.profile.variants) expect(text).toContain(variant.id);
  });

  it("names the backend difference, and for fake models neither recommends a model nor prints the hint", async () => {
    const comparison = await compare();
    expect(formatComparisonReport(comparison, date)).toContain("Backend: the eval runs the models on onnxruntime-node");
    const fake = formatComparisonReport(comparison, date, { fakeModels: true });
    expect(fake).toContain("Result: not a measurement");
    expect(fake).not.toMatch(/is better \(/);
    expect(fake).not.toContain(CHANGE_DEFAULT_HINT);
  });

  it("leaves the hint out when the default stays", async () => {
    const comparison = { ...(await compare()), better: "Invented/noise", changesDefault: false, basis: "tie" as const };
    const text = formatComparisonReport(comparison, date);
    expect(text).toContain("no difference on the test labels; the default Invented/noise stays");
    expect(text).not.toContain(CHANGE_DEFAULT_HINT);
  });

  it("records date, stage, dataset counts, each model's commit and run record, and the decision, without any posting content", async () => {
    const comparison = await compare();
    const record = buildComparisonRecord({
      comparison,
      fakeModels: false,
      date,
      versions: { evalApp: "0.0.0", node: "v22.0.0", labelSchema: 1, profileSchema: 1 },
      profile: { profileId: golden.profile.profileId, profileVersion: golden.profile.profileVersion },
      dataset: { labels: golden.dataset.labels.length, postings: 114, sha256: golden.sha256 },
      ai: summarizeAiCalls([]),
    });
    expect(record).toMatchObject({
      schemaVersion: 1,
      date: "2026-12-12T08:30:00.000Z",
      stage: "dense",
      fakeModels: false,
      dataset: { labels: golden.dataset.labels.length, sha256: golden.sha256 },
      decision: { defaultId: "Invented/noise", better: "Invented/words", basis: "mean nDCG on the test set", changesDefault: true },
    });
    expect(record.models.map((model) => [model.id, model.revision, model.embeddingModel])).toEqual([
      ["Invented/noise", "aaaaaaaaaaaabbbbbbbbbbbbccccccccccccdddd", "noise-v1"],
      ["Invented/words", "1111111111112222222222223333333333334444", "fake-hashing-v1"],
    ]);
    for (const model of record.models) {
      expect(model.run).toMatchObject({ stage: "dense", embeddingModel: model.embeddingModel, search: { split: { rule: { name: "stratified-hash" } } } });
      expect(model.run.mean.ndcg).toBe(comparison.candidates.find((entry) => entry.id === model.id)?.run.test.mean.ndcg);
    }
    const json = JSON.stringify(record);
    for (const label of golden.dataset.labels.slice(0, 20)) expect(json).not.toContain(label.snapshot.title);
    expect(comparisonFileName(record)).toBe("2026-12-12T08-30-00-000Z-dense-search-compare.json");
    expect(comparedModelFileName(record, { id: "onnx-community/Gemma-ONNX" })).toBe("2026-12-12T08-30-00-000Z-dense-search-compare-onnx-community-gemma-onnx.json");
  });
});
