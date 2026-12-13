import type { AiCallTotals } from "@job-radar/core";
import type { CvEvalResult } from "./cv-eval.js";
import type { ExplanationRunVersions } from "./explanation-record.js";

export const CV_RECORD_SCHEMA_VERSION = 1;

export interface CvRecordInput {
  result: CvEvalResult;
  date: Date;
  versions: ExplanationRunVersions;
  profile: { profileId: string; profileVersion: number };
  /** Counts and a hash of the cases file, never its content. */
  dataset: { cases: number; sha256: string };
  ai: AiCallTotals;
}

/**
 * What one CV run leaves behind: when, with what versions, model and prompt, the unsupported-line share and the ATS
 * rule results with the keyword coverage, overall and per variant. Counts and numbers only: no posting, CV line or term.
 */
export interface CvRunRecord {
  schemaVersion: typeof CV_RECORD_SCHEMA_VERSION;
  task: "cv";
  /** ISO 8601, UTC. */
  date: string;
  versions: ExplanationRunVersions;
  model: string;
  promptVersion: string;
  requests: number;
  profile: CvRecordInput["profile"];
  dataset: CvRecordInput["dataset"];
  overall: CvEvalResult["overall"];
  variants: CvEvalResult["variants"];
  controls: CvEvalResult["controls"];
  /** The AI calls of the run, summed from the telemetry lines written beside the record. */
  ai: AiCallTotals;
}

export function buildCvRecord({ result, date, versions, profile, dataset, ai }: CvRecordInput): CvRunRecord {
  return {
    schemaVersion: CV_RECORD_SCHEMA_VERSION,
    task: "cv",
    date: date.toISOString(),
    versions,
    model: result.model,
    promptVersion: result.promptVersion,
    requests: result.requests,
    profile,
    dataset,
    overall: result.overall,
    variants: result.variants,
    controls: result.controls,
    ai,
  };
}
