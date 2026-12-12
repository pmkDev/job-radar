import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LABEL_SCHEMA_VERSION, PROFILE_SCHEMA_VERSION } from "@job-radar/core";
import {
  buildBaseline,
  compareToBaseline,
  formatComparison,
  parseBaselineText,
  parseDeviationThresholdsText,
  type Baseline,
  type DeviationThresholds,
} from "../src/baseline.js";
import { loadDataset } from "../src/dataset-files.js";
import { runEval } from "../src/eval.js";
import { evaluateDataset } from "../src/evaluate.js";
import { buildRunRecord, type RunRecord } from "../src/run-record.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const thresholds: DeviationThresholds = { schemaVersion: 1, tolerances: { recall: 0.02, precision: 0.02, ndcg: 0.02, mrr: 0.02 } };

async function goldenRecord(): Promise<RunRecord> {
  const result = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
  return buildRunRecord({
    result,
    date: new Date("2026-12-12T08:30:00.000Z"),
    versions: { evalApp: "0.0.0", node: "v22", labelSchema: LABEL_SCHEMA_VERSION, profileSchema: PROFILE_SCHEMA_VERSION },
    profile: golden.profile,
    dataset: { labels: golden.dataset.labels.length, postings: 114, sha256: golden.sha256 },
    ai: { calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0, estimatedUsd: 0, unknownCostCalls: 0, failedCalls: 0 },
  });
}

/** A copy of the record with one metric of the first variant replaced. */
function withMetric(record: RunRecord, name: "precision" | "ndcg" | "recall", value: number | undefined): RunRecord {
  const [first, ...rest] = record.variants;
  if (first === undefined) throw new Error("no variant");
  return { ...record, variants: [{ ...first, metrics: { ...first.metrics, [name]: value } }, ...rest] };
}

describe("compareToBaseline", () => {
  it("reports no deviation for the run the baseline was made from", async () => {
    const record = await goldenRecord();
    const comparison = compareToBaseline(record, buildBaseline(record), thresholds);
    expect(comparison).toMatchObject({ comparable: true, deviations: [], improvements: [] });
    expect(formatComparison(comparison)).toEqual(["no deviation"]);
  });

  it("keeps a change within the threshold, also exactly at it", async () => {
    const record = await goldenRecord();
    const baseline = buildBaseline(record);
    const first = record.variants[0]!;
    for (const delta of [-0.015, -0.02, 0.02, 0.015]) {
      const comparison = compareToBaseline(withMetric(record, "precision", first.metrics.precision + delta), baseline, thresholds);
      expect(comparison).toMatchObject({ comparable: true, deviations: [], improvements: [] });
    }
  });

  it("reports a metric worse beyond the threshold as a deviation with its delta", async () => {
    const record = await goldenRecord();
    const first = record.variants[0]!;
    const comparison = compareToBaseline(withMetric(record, "precision", first.metrics.precision - 0.1), buildBaseline(record), thresholds);
    if (!comparison.comparable) throw new Error("not comparable");
    expect(comparison.deviations).toEqual([expect.objectContaining({ entry: first.variantId, metric: "precision", status: "worse" })]);
    expect(comparison.deviations[0]?.delta).toBeCloseTo(-0.1, 9);
    expect(comparison.improvements).toEqual([]);
    expect(formatComparison(comparison)[0]).toMatch(/^deviation: .*precision worsened by 0\.1000/);
  });

  it("reports a metric better beyond the threshold as an improvement, not a deviation", async () => {
    const record = await goldenRecord();
    const first = record.variants[0]!;
    const baseline = buildBaseline(withMetric(record, "precision", first.metrics.precision - 0.1));
    const comparison = compareToBaseline(record, baseline, thresholds);
    if (!comparison.comparable) throw new Error("not comparable");
    expect(comparison.deviations).toEqual([]);
    expect(comparison.improvements).toEqual([expect.objectContaining({ entry: first.variantId, metric: "precision", status: "better" })]);
    expect(formatComparison(comparison)[0]).toMatch(/^improvement: /);
  });

  it("reports a metric the run lacks as a deviation", async () => {
    const record = await goldenRecord();
    const comparison = compareToBaseline(withMetric(record, "ndcg", undefined), buildBaseline(record), thresholds);
    if (!comparison.comparable) throw new Error("not comparable");
    expect(comparison.deviations).toEqual([expect.objectContaining({ metric: "ndcg", status: "missing-in-run", run: undefined })]);
  });

  it("reports a metric the baseline lacks as a deviation", async () => {
    const record = await goldenRecord();
    const baseline = buildBaseline(withMetric(record, "recall", undefined));
    const comparison = compareToBaseline(record, baseline, thresholds);
    if (!comparison.comparable) throw new Error("not comparable");
    expect(comparison.deviations).toEqual([expect.objectContaining({ metric: "recall", status: "missing-in-baseline", baseline: undefined })]);
  });

  it("reports a variant the baseline does not know as missing in the baseline", async () => {
    const record = await goldenRecord();
    const baseline = buildBaseline(record);
    const { [record.variants[0]!.variantId]: _dropped, ...rest } = baseline.metrics;
    const comparison = compareToBaseline(record, { ...baseline, metrics: rest }, thresholds);
    if (!comparison.comparable) throw new Error("not comparable");
    expect(comparison.deviations.map((item) => item.status)).toEqual(["missing-in-baseline", "missing-in-baseline", "missing-in-baseline", "missing-in-baseline"]);
  });

  it.each<[string, (record: RunRecord) => RunRecord, string]>([
    ["another dataset", (record) => ({ ...record, dataset: { ...record.dataset, sha256: "0".repeat(64) } }), "the dataset differs"],
    ["another run record schema version", (record) => ({ ...record, schemaVersion: 2 as never }), "run record schema version differs"],
    ["another label schema version", (record) => ({ ...record, versions: { ...record.versions, labelSchema: 99 } }), "label schema version differs"],
    ["another profile schema version", (record) => ({ ...record, versions: { ...record.versions, profileSchema: 99 } }), "profile schema version differs"],
    ["another stage", (record) => ({ ...record, stage: "dense" }), "the stage differs"],
    ["another K", (record) => ({ ...record, ks: { ...record.ks, ndcg: 10 } }), "the K of the metrics differs"],
  ])("reports a run with %s as not comparable", async (_name, change, reason) => {
    const record = await goldenRecord();
    const comparison = compareToBaseline(change(record), buildBaseline(record), thresholds);
    expect(comparison).toMatchObject({ comparable: false, reasons: [expect.stringContaining(reason)] });
    expect(formatComparison(comparison)[0]).toMatch(/^not comparable: /);
  });
});

describe("buildBaseline", () => {
  it("holds only aggregate numbers, models, versions and the date", async () => {
    const record = await goldenRecord();
    const baseline = buildBaseline(record);
    expect(Object.keys(baseline).sort()).toEqual(
      ["date", "dataset", "embeddingModel", "ks", "labelSchema", "metrics", "models", "profileSchema", "promptVersion", "runSchemaVersion", "schemaVersion", "stage"].sort(),
    );
    expect(Object.keys(baseline.metrics).sort()).toEqual([...record.variants.map((variant) => variant.variantId), "mean"].sort());
  });

  it("refuses a parameter search", async () => {
    const record = await goldenRecord();
    expect(() => buildBaseline({ ...record, search: { split: {}, objective: "", space: {}, candidates: 0, chosen: {}, train: {} } as never })).toThrow(expect.objectContaining({ code: "INVALID_OPTION" }));
  });
});

describe("loading a baseline and thresholds", () => {
  it("round-trips a baseline through its text", async () => {
    const baseline = buildBaseline(await goldenRecord());
    expect(parseBaselineText(JSON.stringify(baseline))).toEqual(baseline);
  });

  it("loads the committed thresholds", () => {
    const text = readFileSync(new URL("../baselines/bm25-golden.thresholds.json", import.meta.url), "utf8");
    expect(parseDeviationThresholdsText(text).tolerances.recall).toBeGreaterThan(0);
  });

  const mutate = (baseline: Baseline, change: (copy: Record<string, any>) => void): string => {
    const copy = JSON.parse(JSON.stringify(baseline)) as Record<string, any>;
    change(copy);
    return JSON.stringify(copy);
  };

  it.each<[string, (copy: Record<string, any>) => void, string]>([
    ["a wrong schema version", (copy) => (copy["schemaVersion"] = 2), "baseline.schemaVersion"],
    ["an unknown stage", (copy) => (copy["stage"] = "nope"), "baseline.stage"],
    ["a bad date", (copy) => (copy["date"] = "yesterday"), "baseline.date"],
    ["a bad hash", (copy) => (copy["dataset"].sha256 = "abc"), "baseline.dataset.sha256"],
    ["a metric above 1", (copy) => (copy["metrics"].mean.recall = 1.5), "baseline.metrics.mean.recall"],
    ["an unknown metric", (copy) => (copy["metrics"].mean.title = 1), "baseline.metrics.mean.title"],
    ["a missing mean", (copy) => delete copy["metrics"].mean, "baseline.metrics.mean"],
    ["a bad K", (copy) => (copy["ks"].recall = 0), "baseline.ks.recall"],
  ])("rejects a baseline with %s as INVALID_CONFIG naming the field", async (_name, change, field) => {
    const baseline = buildBaseline(await goldenRecord());
    expect(() => parseBaselineText(mutate(baseline, change))).toThrow(expect.objectContaining({ code: "INVALID_CONFIG", message: expect.stringContaining(field) }));
  });

  it("rejects text that is not JSON and non-objects", () => {
    for (const text of ["{", "[]", "null"]) expect(() => parseBaselineText(text)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
    for (const text of ["{", "[]"]) expect(() => parseDeviationThresholdsText(text)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });

  it("rejects thresholds with a missing, negative or unknown tolerance", () => {
    const ok = { schemaVersion: 1, tolerances: { recall: 0.02, precision: 0.02, ndcg: 0.02, mrr: 0.02 } };
    expect(parseDeviationThresholdsText(JSON.stringify(ok))).toEqual(ok);
    expect(() => parseDeviationThresholdsText(JSON.stringify({ ...ok, tolerances: { ...ok.tolerances, mrr: undefined } }))).toThrow(expect.objectContaining({ code: "INVALID_CONFIG", message: expect.stringContaining("tolerances.mrr") }));
    expect(() => parseDeviationThresholdsText(JSON.stringify({ ...ok, tolerances: { ...ok.tolerances, ndcg: -0.1 } }))).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
    expect(() => parseDeviationThresholdsText(JSON.stringify({ ...ok, tolerances: { ...ok.tolerances, title: 1 } }))).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("the committed baseline", () => {
  it("compares as no deviation against a fresh run on the golden dataset", async () => {
    const baseline = parseBaselineText(readFileSync(new URL("../baselines/bm25-golden.json", import.meta.url), "utf8"));
    const tolerances = parseDeviationThresholdsText(readFileSync(new URL("../baselines/bm25-golden.thresholds.json", import.meta.url), "utf8"));
    const comparison = compareToBaseline(await goldenRecord(), baseline, tolerances);
    expect(formatComparison(comparison)).toEqual(["no deviation"]);
  });
});

describe("eval --update-baseline", () => {
  const run = async (args: string[]) => {
    let stderr = "";
    const exitCode = await runEval(args, { stdout: () => undefined, stderr: (text) => (stderr += text), recordDirectory: join(mkdtempSync(join(tmpdir(), "job-radar-eval-")), "runs"), now: () => new Date("2026-12-12T08:30:00.000Z") });
    return { exitCode, stderr };
  };

  it("writes a baseline that compares as no deviation against its own run", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "job-radar-baseline-")), "nested", "baseline.json");
    expect((await run(["--update-baseline", file])).exitCode).toBe(0);
    const baseline = parseBaselineText(readFileSync(file, "utf8"));
    expect(baseline.date).toBe("2026-12-12T08:30:00.000Z");
    expect(baseline.dataset.sha256).toBe(golden.sha256);
    const comparison = compareToBaseline(await goldenRecord(), baseline, thresholds);
    expect(formatComparison(comparison)).toEqual(["no deviation"]);
  });

  it("writes the baseline also with --no-record", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "job-radar-baseline-")), "baseline.json");
    expect((await run(["--no-record", "--update-baseline", file])).exitCode).toBe(0);
    expect(parseBaselineText(readFileSync(file, "utf8")).stage).toBe("bm25");
  });

  it("refuses --search and --local and writes nothing", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "job-radar-baseline-")), "baseline.json");
    for (const extra of [["--search"], ["--local", "x"]]) {
      const { exitCode, stderr } = await run([...extra, "--update-baseline", file]);
      expect(exitCode).toBe(2);
      expect(stderr).toContain("INVALID_OPTION");
    }
    expect(() => readFileSync(file, "utf8")).toThrow();
    writeFileSync(file, "");
  });
});
