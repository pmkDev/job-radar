import { JobRadarError } from "./errors.js";
import { JUDGE_PROMPT_VERSION, type JudgeCalibration } from "./explanation-judge.js";
import { SHIPPED_JUDGE_CALIBRATIONS } from "./judge-calibration-records.js";

/**
 * The lowest Cohen's kappa at which the judge's verdicts count (0.6 is "substantial" agreement on the usual scale).
 * It is kept in the repository on purpose: the evals and the app use this one value, and changing it is a reviewed change.
 */
export const JUDGE_KAPPA_THRESHOLD = 0.6;

/** The agreement of two raters beyond chance, or why there is none to compute. */
export type KappaResult =
  | { kind: "value"; labels: number; /** From -1 to 1; 1 is perfect agreement, 0 is what chance gives. */ kappa: number; /** The share of items both raters gave the same label. */ observedAgreement: number }
  /** No items, or both raters gave one and the same label to every item: chance explains everything and kappa has no value. */
  | { kind: "undefined"; labels: number; reason: "no-labels" | "no-variation" };

/**
 * Cohen's kappa of two raters who each said yes or no (supported or not) to the same items, in the same order:
 * (observed agreement - agreement expected by chance) / (1 - agreement expected by chance), where chance is the sum over both
 * labels of the product of the raters' shares of that label. Fails with `INVALID_OPTION` for lists of different lengths.
 */
export function cohensKappa(first: readonly boolean[], second: readonly boolean[]): KappaResult {
  if (first.length !== second.length) throw new JobRadarError("INVALID_OPTION", `Cohen's kappa needs one label per item from each rater, not ${first.length} and ${second.length}`);
  const labels = first.length;
  if (labels === 0) return { kind: "undefined", labels, reason: "no-labels" };
  const share = (values: readonly boolean[]): number => values.filter(Boolean).length / labels;
  const [yesFirst, yesSecond] = [share(first), share(second)];
  const chance = yesFirst * yesSecond + (1 - yesFirst) * (1 - yesSecond);
  if (chance === 1) return { kind: "undefined", labels, reason: "no-variation" };
  const observedAgreement = first.filter((value, index) => value === second[index]).length / labels;
  return { kind: "value", labels, kappa: (observedAgreement - chance) / (1 - chance), observedAgreement };
}

/** Whether a kappa reaches the threshold, so that the judge's verdicts count. An undefined kappa never does. */
export function judgeVerdictsCounted(result: KappaResult, threshold: number = JUDGE_KAPPA_THRESHOLD): boolean {
  return result.kind === "value" && result.kappa >= threshold;
}

/**
 * The result of calibrating one judge model: kept in the repository for the pinned model and read by the app. It holds
 * numbers and the model's name only, nothing of the labelled statements.
 */
export interface JudgeCalibrationRecord {
  /** The pinned judge model the record is for; a record never applies to another model. */
  model: string;
  /** The version of the judge's instructions it was measured with; a changed prompt needs a new record. */
  promptVersion: string;
  /** Cohen's kappa of the judge's verdicts with the labels. */
  kappa: number;
  /** The number of labelled statements it was measured on. */
  labels: number;
  /** The day of the measurement, YYYY-MM-DD. */
  date: string;
}

const RECORD_FIELDS = new Set(["model", "promptVersion", "kappa", "labels", "date"]);
const invalid = (detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid judge calibration records: ${detail}`);

/** Records from untrusted JSON. Fails with `INVALID_CONFIG` for an unknown or missing field, a kappa outside -1 to 1, a model twice for one prompt version, or a bad date. */
export function parseJudgeCalibrationRecords(input: unknown): JudgeCalibrationRecord[] {
  if (!Array.isArray(input)) throw invalid("expected a list");
  const seen = new Set<string>();
  return input.map((entry: unknown, index) => {
    const where = `record ${index + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw invalid(`${where} is not an object`);
    const fields = entry as Record<string, unknown>;
    for (const field of Object.keys(fields)) if (!RECORD_FIELDS.has(field)) throw invalid(`${where} has the unknown field "${field}"`);
    const { model, promptVersion, kappa, labels, date } = fields;
    if (typeof model !== "string" || model.trim() === "") throw invalid(`${where} needs a model`);
    if (typeof promptVersion !== "string" || promptVersion.trim() === "") throw invalid(`${where} needs a promptVersion`);
    if (typeof kappa !== "number" || !Number.isFinite(kappa) || kappa < -1 || kappa > 1) throw invalid(`${where}: kappa must be a number from -1 to 1`);
    if (typeof labels !== "number" || !Number.isInteger(labels) || labels < 1) throw invalid(`${where}: labels must be a whole number of 1 or more`);
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalid(`${where}: date must be YYYY-MM-DD`);
    const key = `${model}\n${promptVersion}`;
    if (seen.has(key)) throw invalid(`${where}: "${model}" with ${promptVersion} has two records`);
    seen.add(key);
    return { model, promptVersion, kappa, labels, date };
  });
}

/** The calibration records the repository ships, validated when the module loads. */
export const JUDGE_CALIBRATIONS: readonly JudgeCalibrationRecord[] = parseJudgeCalibrationRecords(SHIPPED_JUDGE_CALIBRATIONS);

/**
 * The calibration state of a judge model, from the committed records: `calibrated` only when a record exists for exactly
 * this model and the current judge prompt version and its kappa reaches the threshold. A record below the threshold, a
 * record for another model or prompt version, or no record at all is `not-calibrated`.
 */
export function judgeCalibrationFor(model: string, records: readonly JudgeCalibrationRecord[] = JUDGE_CALIBRATIONS, threshold: number = JUDGE_KAPPA_THRESHOLD): JudgeCalibration {
  const record = records.find((candidate) => candidate.model === model && candidate.promptVersion === JUDGE_PROMPT_VERSION);
  return record !== undefined && record.kappa >= threshold ? "calibrated" : "not-calibrated";
}
