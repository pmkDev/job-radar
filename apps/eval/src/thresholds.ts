import { JobRadarError } from "@job-radar/core";
import { EVAL_STAGES, METRIC_NAMES, type EvalKs, type EvalResult, type EvalStage, type Metrics } from "./evaluate.js";

/** The lowest metric values a stage may reach on a dataset: data kept in the repository, picked from the first measurement. */
export interface Thresholds {
  stage: EvalStage;
  ks: EvalKs;
  /** Per variant, the minimum of each metric. */
  minimums: Record<string, Record<(typeof METRIC_NAMES)[number], number>>;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid thresholds: ${where}: ${detail}`);

function recordAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function numberAt(where: string, fields: Fields, name: string, { min, max }: { min: number; max: number }): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw invalid(`${where}.${name}`, `expected a number from ${min} to ${max}`);
  return value;
}

/** Thresholds from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseThresholdsText(text: string): Thresholds {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("thresholds", "the file is not valid JSON");
  }
  const fields = recordAt("thresholds", value);
  const stage = EVAL_STAGES.find((candidate) => candidate === fields["stage"]);
  if (stage === undefined) throw invalid("thresholds.stage", `expected one of ${EVAL_STAGES.join(", ")}`);
  const ks = recordAt("thresholds.ks", fields["ks"]);
  const minimums = recordAt("thresholds.minimums", fields["minimums"]);
  const parsed: Thresholds["minimums"] = {};
  for (const [variantId, entry] of Object.entries(minimums)) {
    const where = `thresholds.minimums.${variantId}`;
    const metrics = recordAt(where, entry);
    parsed[variantId] = {
      recall: numberAt(where, metrics, "recall", { min: 0, max: 1 }),
      precision: numberAt(where, metrics, "precision", { min: 0, max: 1 }),
      ndcg: numberAt(where, metrics, "ndcg", { min: 0, max: 1 }),
      mrr: numberAt(where, metrics, "mrr", { min: 0, max: 1 }),
    };
  }
  const bound = { min: 1, max: Number.MAX_SAFE_INTEGER };
  return { stage, ks: { recall: numberAt("thresholds.ks", ks, "recall", bound), precision: numberAt("thresholds.ks", ks, "precision", bound), ndcg: numberAt("thresholds.ks", ks, "ndcg", bound) }, minimums: parsed };
}

/** Whether the thresholds were picked for this stage and these K: only then do they say anything about the result. */
export function thresholdsApply(thresholds: Thresholds, result: Pick<EvalResult, "stage" | "ks">): boolean {
  return thresholds.stage === result.stage && thresholds.ks.recall === result.ks.recall && thresholds.ks.precision === result.ks.precision && thresholds.ks.ndcg === result.ks.ndcg;
}

/** One line per metric below its minimum, per variant the thresholds miss or the result lacks. Empty when every threshold holds. */
export function thresholdFailures(result: EvalResult, thresholds: Thresholds): string[] {
  const failures: string[] = [];
  for (const variant of result.variants) {
    const minimum = thresholds.minimums[variant.variantId];
    if (minimum === undefined) {
      failures.push(`${variant.variantId}: no thresholds for this variant`);
      continue;
    }
    for (const name of METRIC_NAMES) {
      const value: Metrics[typeof name] = variant.metrics[name];
      if (value === undefined || value < minimum[name]) failures.push(`${variant.variantId}: ${name} ${value === undefined ? "is undefined" : value.toFixed(4)} is below the threshold ${minimum[name]}`);
    }
  }
  for (const variantId of Object.keys(thresholds.minimums)) {
    if (!result.variants.some((variant) => variant.variantId === variantId)) failures.push(`${variantId}: thresholds exist but the dataset does not rate this variant`);
  }
  return failures;
}
