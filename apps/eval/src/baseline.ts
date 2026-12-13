import { JobRadarError } from "@job-radar/core";
import { EVAL_STAGES, METRIC_NAMES, type EvalKs, type EvalStage } from "./evaluate.js";
import type { RunRecord } from "./run-record.js";

export const BASELINE_SCHEMA_VERSION = 1;

export type MetricName = (typeof METRIC_NAMES)[number];

/** The id of the entry that holds the mean over the variants. */
export const MEAN_ENTRY = "mean";

/**
 * The metrics of one eval run on the invented golden dataset, kept in the repository as the point later runs are compared to.
 * It holds aggregate numbers, the models and the date, never a posting, a title, a text or a company.
 */
export interface Baseline {
  schemaVersion: typeof BASELINE_SCHEMA_VERSION;
  /** ISO 8601, UTC: the date of the run the baseline was written from. */
  date: string;
  stage: EvalStage;
  ks: EvalKs;
  /** The schema version of the run records this baseline was made from; a run of another version is not comparable. */
  runSchemaVersion: number;
  labelSchema: number;
  profileSchema: number;
  models: string[];
  embeddingModel: string | null;
  promptVersion: string | null;
  /** Counts and the hash of the dataset file; a run on another dataset is not comparable. */
  dataset: { labels: number; postings: number; sha256: string };
  /** Per variant id, and under "mean", the metrics. A metric that was undefined in the run is left out. */
  metrics: Record<string, Partial<Record<MetricName, number>>>;
}

/** How far a metric may move from the baseline before it counts as a deviation: one absolute value per metric, the same for every variant. */
export interface DeviationThresholds {
  schemaVersion: typeof BASELINE_SCHEMA_VERSION;
  tolerances: Record<MetricName, number>;
}

type Fields = Record<string, unknown>;

const invalid = (what: string, where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid ${what}: ${where}: ${detail}`);

function parseJson(what: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalid(what, what, "the file is not valid JSON");
  }
}

function recordAt(what: string, where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(what, where, "expected an object");
  return value as Fields;
}

function numberAt(what: string, where: string, fields: Fields, name: string, { min, max }: { min: number; max: number }): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw invalid(what, `${where}.${name}`, `expected a number from ${min} to ${max}`);
  return value;
}

function integerAt(what: string, where: string, fields: Fields, name: string, min: number): number {
  const value = numberAt(what, where, fields, name, { min, max: Number.MAX_SAFE_INTEGER });
  if (!Number.isInteger(value)) throw invalid(what, `${where}.${name}`, "expected a whole number");
  return value;
}

function stringAt(what: string, where: string, fields: Fields, name: string): string {
  const value = fields[name];
  if (typeof value !== "string" || value === "") throw invalid(what, `${where}.${name}`, "expected a non-empty string");
  return value;
}

function nullableStringAt(what: string, where: string, fields: Fields, name: string): string | null {
  return fields[name] === null ? null : stringAt(what, where, fields, name);
}

function schemaVersionAt(what: string, fields: Fields): void {
  if (fields["schemaVersion"] !== BASELINE_SCHEMA_VERSION) throw invalid(what, `${what}.schemaVersion`, `expected ${BASELINE_SCHEMA_VERSION}`);
}

/** A baseline from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseBaselineText(text: string): Baseline {
  const what = "baseline";
  const fields = recordAt(what, what, parseJson(what, text));
  schemaVersionAt(what, fields);
  const date = stringAt(what, what, fields, "date");
  if (Number.isNaN(Date.parse(date))) throw invalid(what, "baseline.date", "expected an ISO 8601 date");
  const stage = EVAL_STAGES.find((candidate) => candidate === fields["stage"]);
  if (stage === undefined) throw invalid(what, "baseline.stage", `expected one of ${EVAL_STAGES.join(", ")}`);
  const ks = recordAt(what, "baseline.ks", fields["ks"]);
  const models = fields["models"];
  if (!Array.isArray(models) || models.some((model) => typeof model !== "string" || model === "")) throw invalid(what, "baseline.models", "expected a list of model names");
  const dataset = recordAt(what, "baseline.dataset", fields["dataset"]);
  const sha256 = stringAt(what, "baseline.dataset", dataset, "sha256");
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw invalid(what, "baseline.dataset.sha256", "expected a SHA-256 in hex");
  const metrics = recordAt(what, "baseline.metrics", fields["metrics"]);
  const parsed: Baseline["metrics"] = {};
  for (const [id, entry] of Object.entries(metrics)) {
    const where = `baseline.metrics.${id}`;
    const values = recordAt(what, where, entry);
    for (const key of Object.keys(values)) if (!METRIC_NAMES.some((name) => name === key)) throw invalid(what, `${where}.${key}`, `unknown metric, expected ${METRIC_NAMES.join(", ")}`);
    const metric: Partial<Record<MetricName, number>> = {};
    for (const name of METRIC_NAMES) if (name in values) metric[name] = numberAt(what, where, values, name, { min: 0, max: 1 });
    parsed[id] = metric;
  }
  if (!(MEAN_ENTRY in parsed)) throw invalid(what, "baseline.metrics.mean", "expected the mean over the variants");
  return {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    date,
    stage,
    ks: { recall: integerAt(what, "baseline.ks", ks, "recall", 1), precision: integerAt(what, "baseline.ks", ks, "precision", 1), ndcg: integerAt(what, "baseline.ks", ks, "ndcg", 1) },
    runSchemaVersion: integerAt(what, "baseline", fields, "runSchemaVersion", 1),
    labelSchema: integerAt(what, "baseline", fields, "labelSchema", 1),
    profileSchema: integerAt(what, "baseline", fields, "profileSchema", 1),
    models: [...models] as string[],
    embeddingModel: nullableStringAt(what, "baseline", fields, "embeddingModel"),
    promptVersion: nullableStringAt(what, "baseline", fields, "promptVersion"),
    dataset: { labels: integerAt(what, "baseline.dataset", dataset, "labels", 0), postings: integerAt(what, "baseline.dataset", dataset, "postings", 0), sha256 },
    metrics: parsed,
  };
}

/** The deviation thresholds from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseDeviationThresholdsText(text: string): DeviationThresholds {
  const what = "deviation thresholds";
  const fields = recordAt(what, what, parseJson(what, text));
  schemaVersionAt(what, fields);
  const tolerances = recordAt(what, "tolerances", fields["tolerances"]);
  for (const key of Object.keys(tolerances)) if (!METRIC_NAMES.some((name) => name === key)) throw invalid(what, `tolerances.${key}`, `unknown metric, expected ${METRIC_NAMES.join(", ")}`);
  const bound = { min: 0, max: 1 };
  return {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    tolerances: {
      recall: numberAt(what, "tolerances", tolerances, "recall", bound),
      precision: numberAt(what, "tolerances", tolerances, "precision", bound),
      ndcg: numberAt(what, "tolerances", tolerances, "ndcg", bound),
      mrr: numberAt(what, "tolerances", tolerances, "mrr", bound),
    },
  };
}

/** The metrics of a run record as read back from a file: a metric that was undefined in the run is absent. */
export type RecordedMetrics = Partial<Record<MetricName, number | undefined>>;

/** What `compareToBaseline` needs of a run: a full `RunRecord` is one, and so is what the drift check reads back from a record file. */
export interface ComparableRun {
  schemaVersion: number;
  stage: EvalStage;
  ks: EvalKs;
  dataset: { sha256: string };
  versions: { labelSchema: number; profileSchema: number };
  variants: readonly { variantId: string; metrics: RecordedMetrics }[];
  mean: RecordedMetrics;
}

function metricsOf(metrics: RecordedMetrics): Partial<Record<MetricName, number>> {
  const result: Partial<Record<MetricName, number>> = {};
  for (const name of METRIC_NAMES) {
    const value = metrics[name];
    if (value !== undefined) result[name] = value;
  }
  return result;
}

/** The baseline of a run record: its metrics, models, versions and date. A parameter search has no plain measurement to keep. */
export function buildBaseline(record: RunRecord): Baseline {
  if (record.search !== null) throw new JobRadarError("INVALID_OPTION", "A parameter search is no baseline: run without --search");
  const metrics: Baseline["metrics"] = {};
  for (const variant of record.variants) metrics[variant.variantId] = metricsOf(variant.metrics);
  metrics[MEAN_ENTRY] = metricsOf(record.mean);
  return {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    date: record.date,
    stage: record.stage,
    ks: record.ks,
    runSchemaVersion: record.schemaVersion,
    labelSchema: record.versions.labelSchema,
    profileSchema: record.versions.profileSchema,
    models: record.models,
    embeddingModel: record.embeddingModel,
    promptVersion: record.promptVersion,
    dataset: record.dataset,
    metrics,
  };
}

/**
 * How one metric of the run stands against the baseline: "within" the threshold, "worse" or "better" beyond it, or
 * missing in the run (a metric the baseline has) or in the baseline (one the run has).
 */
export type MetricStatus = "within" | "worse" | "better" | "missing-in-run" | "missing-in-baseline";

export interface MetricComparison {
  /** The variant id or "mean". */
  entry: string;
  metric: MetricName;
  baseline: number | undefined;
  run: number | undefined;
  /** run - baseline; undefined when either is missing. Negative is worse: every metric is higher-is-better. */
  delta: number | undefined;
  tolerance: number;
  status: MetricStatus;
}

export type Comparison =
  | { comparable: false; reasons: string[] }
  | {
      comparable: true;
      metrics: MetricComparison[];
      /** The metrics that are worse beyond the threshold or missing: what an alarm is made of. */
      deviations: MetricComparison[];
      /** The metrics that are better beyond the threshold: reported, never an alarm. */
      improvements: MetricComparison[];
    };

/** Why a run cannot be compared to the baseline: another dataset, schema version, stage or K. Empty when it can. */
export function incomparableReasons(record: ComparableRun, baseline: Baseline): string[] {
  const reasons: string[] = [];
  if (record.dataset.sha256 !== baseline.dataset.sha256) reasons.push("the dataset differs");
  if (record.schemaVersion !== baseline.runSchemaVersion) reasons.push(`the run record schema version differs (${record.schemaVersion}, baseline ${baseline.runSchemaVersion})`);
  if (record.versions.labelSchema !== baseline.labelSchema) reasons.push(`the label schema version differs (${record.versions.labelSchema}, baseline ${baseline.labelSchema})`);
  if (record.versions.profileSchema !== baseline.profileSchema) reasons.push(`the profile schema version differs (${record.versions.profileSchema}, baseline ${baseline.profileSchema})`);
  if (record.stage !== baseline.stage) reasons.push(`the stage differs (${record.stage}, baseline ${baseline.stage})`);
  if (record.ks.recall !== baseline.ks.recall || record.ks.precision !== baseline.ks.precision || record.ks.ndcg !== baseline.ks.ndcg) reasons.push("the K of the metrics differs");
  return reasons;
}

/**
 * Compares the metrics of a run with the baseline, per variant and for the mean. Every metric is higher-is-better: a drop of
 * more than the tolerance is "worse", a rise of more than the tolerance is "better" (an improvement, no alarm), anything
 * between is "within". Pure: no files, no clock.
 */
export function compareToBaseline(record: ComparableRun, baseline: Baseline, thresholds: DeviationThresholds): Comparison {
  const reasons = incomparableReasons(record, baseline);
  if (reasons.length > 0) return { comparable: false, reasons };
  const run: Baseline["metrics"] = {};
  for (const variant of record.variants) run[variant.variantId] = metricsOf(variant.metrics);
  run[MEAN_ENTRY] = metricsOf(record.mean);
  const entries = [...new Set([...Object.keys(baseline.metrics), ...Object.keys(run)])];
  const metrics: MetricComparison[] = [];
  for (const entry of entries) {
    for (const metric of METRIC_NAMES) {
      const before = baseline.metrics[entry]?.[metric];
      const now = run[entry]?.[metric];
      if (before === undefined && now === undefined) continue;
      const tolerance = thresholds.tolerances[metric];
      const delta = before === undefined || now === undefined ? undefined : now - before;
      // A float difference of exactly the tolerance must count as within: round away the binary noise.
      const rounded = delta === undefined ? undefined : Math.round(delta * 1e9) / 1e9;
      const status: MetricStatus =
        before === undefined ? "missing-in-baseline" : now === undefined ? "missing-in-run" : rounded !== undefined && rounded < -tolerance ? "worse" : rounded !== undefined && rounded > tolerance ? "better" : "within";
      metrics.push({ entry, metric, baseline: before, run: now, delta, tolerance, status });
    }
  }
  return {
    comparable: true,
    metrics,
    deviations: metrics.filter((item) => item.status === "worse" || item.status === "missing-in-run" || item.status === "missing-in-baseline"),
    improvements: metrics.filter((item) => item.status === "better"),
  };
}

/** One line per deviation, improvement or reason; "no deviation" when the run matches the baseline. */
export function formatComparison(comparison: Comparison): string[] {
  if (!comparison.comparable) return comparison.reasons.map((reason) => `not comparable: ${reason}`);
  const describe = (item: MetricComparison): string => {
    const label = `${item.entry}: ${item.metric}`;
    if (item.status === "missing-in-run") return `${label} is missing in the run (baseline ${item.baseline?.toFixed(4)})`;
    if (item.status === "missing-in-baseline") return `${label} is missing in the baseline (run ${item.run?.toFixed(4)})`;
    return `${label} ${item.status === "worse" ? "worsened" : "improved"} by ${Math.abs(item.delta ?? 0).toFixed(4)} (baseline ${item.baseline?.toFixed(4)}, run ${item.run?.toFixed(4)}, tolerance ${item.tolerance})`;
  };
  const lines = [...comparison.deviations.map((item) => `deviation: ${describe(item)}`), ...comparison.improvements.map((item) => `improvement: ${describe(item)}`)];
  return lines.length === 0 ? ["no deviation"] : lines;
}
