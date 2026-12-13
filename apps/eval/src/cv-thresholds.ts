import { JobRadarError } from "@job-radar/core";
import type { CvEvalResult } from "./cv-eval.js";

/** The limits the CV task must keep on a dataset: data kept in the repository. */
export interface CvThresholds {
  /** The highest share of unsupported lines among the measured CVs; zero is the target. */
  unsupportedShareMax: number;
  /** The lowest share of CVs that must pass every ATS rule, in each rule. */
  atsRulePassRateMin: number;
  /** The lowest mean keyword coverage in percent. */
  keywordCoverageMin: number;
}

const BOUNDS = { unsupportedShareMax: 1, atsRulePassRateMin: 1, keywordCoverageMin: 100 } as const;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid CV thresholds: ${where}: ${detail}`);

/** Thresholds from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseCvThresholdsText(text: string): CvThresholds {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("thresholds", "the file is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("thresholds", "expected an object");
  const fields = value as Record<string, unknown>;
  if (fields["task"] !== "cv") throw invalid("thresholds.task", 'expected "cv"');
  const read = (name: keyof typeof BOUNDS): number => {
    const number = fields[name];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > BOUNDS[name]) throw invalid(`thresholds.${name}`, `expected a number from 0 to ${BOUNDS[name]}`);
    return number;
  };
  return { unsupportedShareMax: read("unsupportedShareMax"), atsRulePassRateMin: read("atsRulePassRateMin"), keywordCoverageMin: read("keywordCoverageMin") };
}

/**
 * One line per limit the result misses (or cannot be measured against). Empty when every threshold holds. A control
 * line the check did not catch is a failure too: the metric would then miss unsupported lines.
 */
export function cvThresholdFailures(result: CvEvalResult, thresholds: CvThresholds): string[] {
  const failures: string[] = [];
  const { unsupportedShare } = result.overall.lines;
  if (unsupportedShare === undefined) failures.push("the unsupported-line share is undefined (no CV line was measured)");
  else if (unsupportedShare > thresholds.unsupportedShareMax) failures.push(`the unsupported-line share ${unsupportedShare.toFixed(4)} is above the threshold ${thresholds.unsupportedShareMax}`);
  for (const { rule, passed, cvs } of result.overall.atsRules) {
    if (cvs === 0) failures.push(`ATS rule ${rule} is undefined (no CV was measured)`);
    else if (passed / cvs < thresholds.atsRulePassRateMin) failures.push(`ATS rule ${rule} passed for ${passed} of ${cvs} CVs, below the threshold ${thresholds.atsRulePassRateMin}`);
  }
  const coverage = result.overall.keywordCoverage;
  if (coverage === undefined) failures.push("the keyword coverage is undefined (no posting has must-have terms)");
  else if (coverage.meanPercent < thresholds.keywordCoverageMin) failures.push(`the mean keyword coverage ${coverage.meanPercent} % is below the threshold ${thresholds.keywordCoverageMin} %`);
  if (result.controls.caught < result.controls.cases) failures.push(`the check caught ${result.controls.caught} of ${result.controls.cases} control cases with a deliberately unsupported line`);
  return failures;
}
