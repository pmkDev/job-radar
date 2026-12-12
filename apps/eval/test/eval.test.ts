import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLabelDatasetText, summarizeAiCalls } from "@job-radar/core";
import { readTelemetryFile } from "@job-radar/core/node";
import { runEval } from "../src/eval.js";
import type { RunRecord } from "../src/run-record.js";
import { goldenFile, goldenFolder } from "./support.js";

const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-eval-"));

async function run(args: string[], extra: { root?: string } = {}) {
  const recordDirectory = join(temporary(), "runs");
  let stdout = "";
  let stderr = "";
  const exitCode = await runEval(args, {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    recordDirectory,
    now: () => new Date("2026-12-12T08:30:00.000Z"),
    ...extra,
  });
  const files = (() => {
    try {
      return readdirSync(recordDirectory);
    } catch {
      return [];
    }
  })();
  return { exitCode, stdout, stderr, recordDirectory, files };
}

describe("eval command: the golden dataset", () => {
  it("prints the four metrics per variant, the rating mapping and the success target", async () => {
    const { exitCode, stdout } = await run([]);
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/variant\s+postings\s+Recall@100\s+Precision@20\s+nDCG@20\s+MRR/);
    for (const variantId of ["backend-platform", "data-platform"]) expect(stdout).toMatch(new RegExp(`${variantId}\\s+114\\s+\\d\\.\\d{3}`));
    expect(stdout).toContain('a rating of 2 or 3 is "interesting"');
    expect(stdout).toContain('only a rating of 3 is "clearly fitting"');
    expect(stdout).toContain("at least half of the top 20 rated interesting, and no clearly fitting posting missing from the top 100");
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("writes one run record with the versions, models, prompt version, embedding model, profile version and metrics", async () => {
    const { files, recordDirectory } = await run([]);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-bm25.json"]);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record).toMatchObject({
      schemaVersion: 1,
      date: "2026-12-12T08:30:00.000Z",
      stage: "bm25",
      models: [],
      promptVersion: null,
      embeddingModel: null,
      profile: { profileId: "golden-profile", profileVersion: 1 },
      ks: { recall: 100, precision: 20, ndcg: 20 },
      ratingMapping: { interesting: 2, clearlyFitting: 3 },
      versions: { labelSchema: 1, profileSchema: 1 },
      dataset: { labels: 228, postings: 114 },
    });
    expect(record.versions.node).toBe(process.version);
    expect(record.variants.map((variant) => variant.variantId)).toEqual(["backend-platform", "data-platform"]);
    expect(record.variants[0]?.metrics.precision).toBeGreaterThan(0);
    expect(record.dataset.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never writes a posting, a title, a text or a company of the dataset into the record", async () => {
    const { files, recordDirectory } = await run([]);
    const text = readFileSync(join(recordDirectory, files[0] ?? ""), "utf8");
    const { labels } = parseLabelDatasetText(goldenFile("labels.json"));
    for (const { snapshot } of labels) {
      expect(text).not.toContain(snapshot.id);
      expect(text).not.toContain(snapshot.title);
      expect(text).not.toContain(snapshot.company);
      expect(text).not.toContain(snapshot.text.slice(0, 40));
    }
  });

  it("writes no record with --no-record", async () => {
    const { exitCode, files } = await run(["--no-record"]);
    expect(exitCode).toBe(0);
    expect(files).toEqual([]);
  });

  it("takes K from the options and then no longer checks the committed thresholds", async () => {
    const { exitCode, stdout } = await run(["--recall-k", "50", "--precision-k", "10", "--ndcg-k", "5", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/Recall@50\s+Precision@10\s+nDCG@5\s+MRR/);
    expect(stdout).toContain("Thresholds: not checked");
  });

  it("measures the stage after the hard filters on request", async () => {
    const { stdout, files } = await run(["--stage", "hard-filters+bm25"]);
    expect(stdout).toContain("stage: hard-filters+bm25");
    expect(files[0]).toMatch(/hard-filters-bm25\.json$/);
  });

  it("exits with 1 and names the metric when a threshold is not met", async () => {
    const thresholds = join(temporary(), "strict.json");
    writeFileSync(
      thresholds,
      JSON.stringify({ stage: "bm25", ks: { recall: 100, precision: 20, ndcg: 20 }, minimums: Object.fromEntries(["backend-platform", "data-platform"].map((id) => [id, { recall: 1, precision: 1, ndcg: 1, mrr: 1 }])) }),
    );
    const { exitCode, stdout } = await run(["--thresholds", thresholds, "--no-record"]);
    expect(exitCode).toBe(1);
    expect(stdout).toContain("Thresholds: NOT met");
    expect(stdout).toMatch(/backend-platform: precision 0\.7000 is below the threshold 1/);
  });
});

describe("eval command: the dense stage", () => {
  it("measures the dense stage on the golden dataset against its committed thresholds and says which fake model it used", async () => {
    const { exitCode, stdout } = await run(["--stage", "dense", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("stage: dense (query builder goals-and-facts, embedding model fake-hashing-v1, chunks of 120 words overlapping by 20, best 2 chunks)");
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("records the embedding model and the dense settings in the run record", async () => {
    const { files, recordDirectory } = await run(["--stage", "dense"]);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-dense.json"]);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record).toMatchObject({ stage: "dense", embeddingModel: "fake-hashing-v1", dense: { chunkSize: 120, chunkOverlap: 20, bestChunks: 2 } });
  });

  it("does not check the BM25 thresholds for the dense stage with the hard filters", async () => {
    const { exitCode, stdout } = await run(["--stage", "hard-filters+dense", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Thresholds: not checked");
  });

  it("searches the chunk size and reports the chosen one", async () => {
    const { exitCode, stdout } = await run(["--stage", "dense", "--search", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/chunkSize: 40, 80, 160, 320/);
    expect(stdout).toMatch(/Chosen parameters: chunkSize \d+, chunkOverlap \d+, bestChunks \d, queryBuilder/);
  });
});

describe("eval command: the fused stage", () => {
  it("prints BM25, dense and fused metrics side by side per variant and checks the fused thresholds", async () => {
    const { exitCode, stdout } = await run(["--stage", "fused", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("stage: fused (");
    expect(stdout).toContain("Reciprocal Rank Fusion constant 60");
    expect(stdout).toMatch(/variant\s+ranking\s+Recall@100\s+Precision@20\s+nDCG@20\s+MRR/);
    for (const variantId of ["backend-platform", "data-platform", "mean"]) {
      for (const ranking of ["BM25", "dense", "fused"]) expect(stdout).toMatch(new RegExp(`${variantId}\\s+${ranking}\\s+\\d\\.\\d{3}`));
    }
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("takes the fusion constant from --fusion-constant and says so in the report and the record", async () => {
    const { exitCode, stdout, files, recordDirectory } = await run(["--stage", "fused", "--fusion-constant", "10"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Reciprocal Rank Fusion constant 10");
    // The committed thresholds were picked with the constant 60 and are not checked for another one.
    expect(stdout).not.toContain("Thresholds");
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-fused.json"]);
    expect(record).toMatchObject({ stage: "fused", fusion: { constant: 10 }, embeddingModel: "fake-hashing-v1", dense: { chunkSize: 120 } });
    expect(record.rankings?.map(({ ranking }) => ranking)).toEqual(["bm25", "dense", "fused"]);
    expect(record.rankings?.at(-1)?.mean).toEqual(record.mean);
  });

  it("leaves `fusion` and `rankings` null in the record of a BM25 run", async () => {
    const { files, recordDirectory } = await run([]);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record).toMatchObject({ fusion: null, rankings: null });
  });

  it("does not check the fused thresholds for the fused stage with the hard filters", async () => {
    const { exitCode, stdout } = await run(["--stage", "hard-filters+fused", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Thresholds: not checked");
  });

  it("searches the fusion constant and reports it with the test metrics side by side", async () => {
    const { exitCode, stdout } = await run(["--stage", "fused", "--search", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/fusionConstant: 1, 10, 30, 60, 100/);
    expect(stdout).toMatch(/Chosen parameters: fusionConstant \d+, queryBuilder/);
    expect(stdout).toMatch(/Test metrics[^\n]*\n\s*variant\s+ranking/);
  });

  it("refuses a fusion constant that is not a number of 0 or more, and --fusion-constant with --search", async () => {
    for (const value of ["-1", "abc", ""]) {
      const { exitCode, stderr } = await run(["--stage", "fused", "--fusion-constant", value, "--no-record"]);
      expect(exitCode).toBe(2);
      expect(stderr).toContain("--fusion-constant");
    }
    const search = await run(["--stage", "fused", "--search", "--fusion-constant", "10", "--no-record"]);
    expect(search.exitCode).toBe(2);
    expect(search.stderr).toContain("--fusion-constant");
  });
});

describe("eval command: the reranked stage", () => {
  it("prints the reranked metrics next to BM25, dense and fused and checks the reranked thresholds", async () => {
    const { exitCode, stdout } = await run(["--stage", "reranked", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("stage: reranked (");
    expect(stdout).toContain("fake reranker fake-reranker-v1 with prompt reranking@1 (200 postings in 20 requests, 0 failed, 0 repaired)");
    for (const variantId of ["backend-platform", "data-platform", "mean"]) {
      for (const ranking of ["BM25", "dense", "fused", "reranked"]) expect(stdout).toMatch(new RegExp(`${variantId}\\s+${ranking}\\s+\\d\\.\\d{3}`));
    }
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("puts the model and the prompt version of the reranker in the run record", async () => {
    const { files, recordDirectory } = await run(["--stage", "reranked"]);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-reranked.json", "2026-12-12T08-30-00-000Z-reranked.telemetry.jsonl"]);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record).toMatchObject({
      stage: "reranked",
      models: ["fake-reranker-v1"],
      promptVersion: "reranking@1",
      reranking: { sent: 200, batches: 20, failedBatches: 0, repairedBatches: 0 },
      fusion: { constant: 60 },
    });
    expect(record.rankings?.map(({ ranking }) => ranking)).toEqual(["bm25", "dense", "fused", "reranked"]);
    expect(record.rankings?.at(-1)?.mean).toEqual(record.mean);
  });

  it("leaves the reranking of the record empty for the stages without it", async () => {
    const { files, recordDirectory } = await run(["--stage", "fused"]);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record).toMatchObject({ models: [], promptVersion: null, reranking: null });
  });

  it("does not check the reranked thresholds for the reranked stage with the hard filters", async () => {
    const { exitCode, stdout } = await run(["--stage", "hard-filters+reranked", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Thresholds: not checked");
  });
});

describe("eval command: parameter search", () => {
  it("prints the split, the chosen parameters and the training and test metrics apart", async () => {
    const { exitCode, stdout } = await run(["--search", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("stratified by variant and rating");
    expect(stdout).toMatch(/Chosen parameters: k1 [\d.]+, b [\d.]+, queryBuilder [a-z-]+/);
    const training = stdout.indexOf("Training metrics");
    const test = stdout.indexOf("Test metrics");
    expect(training).toBeGreaterThan(-1);
    expect(test).toBeGreaterThan(training);
    expect(stdout).not.toContain("Thresholds");
  });

  it("stores the chosen parameters and the split rule in the run record, and nothing from the dataset", async () => {
    const { files, recordDirectory, exitCode } = await run(["--search"]);
    expect(exitCode).toBe(0);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-bm25-search.json"]);
    const text = readFileSync(join(recordDirectory, files[0] ?? ""), "utf8");
    const record = JSON.parse(text) as RunRecord;
    expect(record.search).toMatchObject({ split: { rule: { name: "stratified-hash", testShare: 0.25 }, trainLabels: 168, testLabels: 60 }, candidates: 60 });
    expect(record.search?.chosen).toMatchObject({ k1: record.bm25.k1, b: record.bm25.b, queryBuilder: record.queryBuilder });
    expect(record.search?.train.variants).toHaveLength(2);
    expect(record.variants.every((variant) => variant.postings === 30)).toBe(true);
    for (const { snapshot } of parseLabelDatasetText(goldenFile("labels.json")).labels) {
      expect(text).not.toContain(snapshot.id);
      expect(text).not.toContain(snapshot.title);
    }
  });

  it("leaves `search` null in the record of a plain run", async () => {
    const { files, recordDirectory } = await run([]);
    expect((JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord).search).toBeNull();
  });

  it("refuses --query-builder and --thresholds together with --search", async () => {
    for (const extra of [["--query-builder", "goals"], ["--thresholds", "x.json"]]) {
      const { exitCode, stderr } = await run(["--search", ...extra, "--no-record"]);
      expect(exitCode).toBe(2);
      expect(stderr).toContain("--search");
    }
  });
});

describe("eval command: where the dataset comes from", () => {
  /** A repository root with the golden dataset copied into the ignored local folder, as a real dataset would be. */
  function rootWithLocalDataset(name: string): string {
    const root = temporary();
    cpSync(goldenFolder, join(root, "datasets", "local", name), { recursive: true });
    return root;
  }

  it("reads a dataset from a given folder", async () => {
    const { exitCode, stdout } = await run(["--dataset", goldenFolder, "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("backend-platform");
    expect(stdout).not.toContain("Thresholds: not checked");
  });

  it("reads a dataset file with the profile next to it, or the one given", async () => {
    const folder = temporary();
    writeFileSync(join(folder, "ratings.json"), goldenFile("labels.json"));
    expect((await run(["--dataset", join(folder, "ratings.json"), "--no-record"])).stderr).toContain("profile");
    writeFileSync(join(folder, "profile.json"), goldenFile("profile.json"));
    expect((await run(["--dataset", join(folder, "ratings.json"), "--no-record"])).exitCode).toBe(0);
    const elsewhere = temporary();
    writeFileSync(join(elsewhere, "mine.json"), goldenFile("profile.json"));
    expect((await run(["--dataset", join(folder, "ratings.json"), "--profile", join(elsewhere, "mine.json"), "--no-record"])).exitCode).toBe(0);
  });

  it("reads a dataset from the ignored local folder by name, and the folder itself without a name", async () => {
    const root = rootWithLocalDataset("mine");
    const named = await run(["--local", "mine", "--no-record"], { root });
    expect(named.exitCode).toBe(0);
    expect(named.stdout).toContain("backend-platform");
    mkdirSync(join(root, "datasets", "local"), { recursive: true });
    cpSync(goldenFolder, join(root, "datasets", "local"), { recursive: true });
    expect((await run(["--local", "", "--no-record"], { root })).exitCode).toBe(0);
  });

  it("refuses a local name that leaves the folder", async () => {
    const { exitCode, stderr } = await run(["--local", "../elsewhere", "--no-record"], { root: temporary() });
    expect(exitCode).toBe(2);
    expect(stderr).toContain("INVALID_OPTION");
  });

  it("reports a missing dataset and an unreadable one with exit code 2", async () => {
    const missing = await run(["--dataset", join(temporary(), "nope"), "--no-record"]);
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain("does not exist");
    const folder = temporary();
    writeFileSync(join(folder, "labels.json"), "{}");
    writeFileSync(join(folder, "profile.json"), goldenFile("profile.json"));
    const broken = await run(["--dataset", folder, "--no-record"]);
    expect(broken.exitCode).toBe(2);
    expect(broken.stderr).toContain("INVALID_LABEL");
  });
});

describe("eval command: wrong usage", () => {
  it.each([
    [["--stage", "rerank"], "--stage must be one of"],
    [["--recall-k", "0"], "--recall-k must be a whole number"],
    [["--query-builder", "magic"], "--query-builder must be one of"],
    [["--dataset", "a", "--local", "b"], "not both"],
    [["--unknown"], "usage:"],
  ])("exits with 2 for %j", async (args, message) => {
    const { exitCode, stderr } = await run(args);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(message);
  });
});

describe("eval command: telemetry", () => {
  it("writes one telemetry line per AI call and a run record whose totals equal the sum of the lines", async () => {
    const { exitCode, files, recordDirectory, stdout } = await run(["--stage", "reranked"]);
    expect(exitCode).toBe(0);
    const [recordFile, telemetryFile] = files;
    expect(recordFile).toMatch(/-reranked\.json$/);
    expect(telemetryFile).toMatch(/-reranked\.telemetry\.jsonl$/);
    expect(stdout).toContain("Telemetry:");
    const record = JSON.parse(readFileSync(join(recordDirectory, recordFile ?? ""), "utf8")) as RunRecord;
    const calls = await readTelemetryFile(join(recordDirectory, telemetryFile ?? ""));
    expect(calls.length).toBeGreaterThan(0);
    expect(record.reranking?.sent).toBeGreaterThan(0);
    expect(calls).toHaveLength(record.reranking?.batches ?? -1);
    for (const call of calls) expect(call).toMatchObject({ provider: "fake-reranker", operation: "structured", model: "fake-reranker-v1", task: "reranking", promptVersion: "reranking@1", cacheHit: false });
    expect(record.ai).toEqual(summarizeAiCalls(calls));
    expect(record.ai.calls).toBe(calls.length);
    expect(record.ai.inputTokens).toBeGreaterThan(0);
    // The fake model has no price: the cost is unknown, not zero.
    expect(record.ai.unknownCostCalls).toBe(calls.length);
  });

  it("holds no posting text in the telemetry lines", async () => {
    const { files, recordDirectory } = await run(["--stage", "reranked"]);
    const text = readFileSync(join(recordDirectory, files[1] ?? ""), "utf8");
    for (const line of text.trim().split("\n")) expect(Object.keys(JSON.parse(line) as object).sort()).toEqual(["cacheHit", "cost", "latencyMs", "model", "operation", "priceTableVersion", "promptVersion", "provider", "retries", "schemaFailures", "task", "timestamp", "usage"]);
  });

  it("records zero calls for a stage without an AI model, and writes no telemetry file", async () => {
    const { files, recordDirectory } = await run([]);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(recordDirectory, files[0] ?? ""), "utf8")) as RunRecord;
    expect(record.ai).toEqual({ calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0, estimatedUsd: 0, unknownCostCalls: 0, failedCalls: 0 });
  });

  it("writes no telemetry file with --no-record", async () => {
    const { files } = await run(["--stage", "reranked", "--no-record"]);
    expect(files).toEqual([]);
  });
});
