import { JobRadarError } from "@job-radar/core";
import type { ExplanationEvalResult } from "./explanation-eval.js";

/** The limits the explanation task must keep on a dataset: data kept in the repository, picked from the first measurement. */
export interface ExplanationThresholds {
  /** The lowest share of requests whose first answer follows the schema. */
  schemaValidityMin: number;
  /** The highest share of unsupported statements; zero is the target. */
  unsupportedRateMax: number;
  /** The widest score spread (highest minus lowest score over the runs of one posting) any posting may show. */
  scoreSpreadMax: number;
}

const FIELDS = ["schemaValidityMin", "unsupportedRateMax", "scoreSpreadMax"] as const;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid explanation thresholds: ${where}: ${detail}`);

/** Thresholds from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseExplanationThresholdsText(text: string): ExplanationThresholds {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("thresholds", "the file is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("thresholds", "expected an object");
  const fields = value as Record<string, unknown>;
  if (fields["task"] !== "explanation") throw invalid("thresholds.task", 'expected "explanation"');
  const bounds = { schemaValidityMin: 1, unsupportedRateMax: 1, scoreSpreadMax: 100 };
  const read = (name: (typeof FIELDS)[number]): number => {
    const number = fields[name];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > bounds[name]) throw invalid(`thresholds.${name}`, `expected a number from 0 to ${bounds[name]}`);
    return number;
  };
  return { schemaValidityMin: read("schemaValidityMin"), unsupportedRateMax: read("unsupportedRateMax"), scoreSpreadMax: read("scoreSpreadMax") };
}

/** One line per limit the result misses (or cannot be measured against). Empty when every threshold holds. */
export function explanationThresholdFailures(result: ExplanationEvalResult, thresholds: ExplanationThresholds): string[] {
  const failures: string[] = [];
  const { rate: validity } = result.schemaValidity;
  if (validity === undefined) failures.push("schema validity is undefined (no request was made)");
  else if (validity < thresholds.schemaValidityMin) failures.push(`schema validity ${validity.toFixed(4)} is below the threshold ${thresholds.schemaValidityMin}`);
  const { unsupportedRate } = result.statements;
  if (unsupportedRate === undefined) failures.push("the unsupported-statement rate is undefined (no statement was answered)");
  else if (unsupportedRate > thresholds.unsupportedRateMax) failures.push(`the unsupported-statement rate ${unsupportedRate.toFixed(4)} is above the threshold ${thresholds.unsupportedRateMax}`);
  const spread = result.scoreSpread;
  if (spread === undefined) failures.push("the score spread is undefined (no posting has two scores)");
  else if (spread.max > thresholds.scoreSpreadMax) failures.push(`the score spread ${spread.max} is above the threshold ${thresholds.scoreSpreadMax}`);
  return failures;
}
