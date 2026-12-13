import type { AiCallTotals } from "@job-radar/core";
import type { ExplanationEvalResult } from "./explanation-eval.js";
import type { RunVersions } from "./run-record.js";

export const EXPLANATION_RECORD_SCHEMA_VERSION = 3;

/** The versions an explanation run depends on: those of a matching run, and the version of the model's answer schema. */
export interface ExplanationRunVersions extends Pick<RunVersions, "evalApp" | "node" | "profileSchema"> {
  answerSchema: number;
}

export interface ExplanationRecordInput {
  result: ExplanationEvalResult;
  date: Date;
  versions: ExplanationRunVersions;
  profile: { profileId: string; profileVersion: number };
  /** Counts and a hash of the cases file, never its content. */
  dataset: { cases: number; sha256: string };
  ai: AiCallTotals;
}

/**
 * What one explanation run leaves behind: when, with what versions, model and prompt, and the four metrics. It holds
 * counts only, no posting, quote or statement of the dataset.
 */
export interface ExplanationRunRecord {
  schemaVersion: typeof EXPLANATION_RECORD_SCHEMA_VERSION;
  task: "explanation";
  /** ISO 8601, UTC. */
  date: string;
  versions: ExplanationRunVersions;
  /** `fake-explainer` or the real provider's id. */
  provider: string;
  model: string;
  /** False when the explainer is the fake one: the numbers then say nothing about a model. */
  measuresModel: boolean;
  /** How the model was reached: `api`, `claude-code` (Claude Code headless with a subscription token; not comparable 1:1 with an API run) or `fake`. */
  transport: string;
  promptVersion: string;
  runsPerPosting: number;
  requests: number;
  profile: ExplanationRecordInput["profile"];
  dataset: ExplanationRecordInput["dataset"];
  schemaValidity: ExplanationEvalResult["schemaValidity"];
  unsupportedStatements: ExplanationEvalResult["statements"];
  scoreSpread: ExplanationEvalResult["scoreSpread"] | null;
  /** Rank correlation of the score with the user's ratings; each entry says `too-few-labels` or `no-variation` instead of a coefficient when it cannot be computed. */
  ratingAgreement: ExplanationEvalResult["ratingAgreement"];
  /** The judge's Cohen's kappa against the labelled statements and whether its verdicts counted; `record` is the entry to commit for a real judge model. Counts and numbers only. */
  judge: ExplanationEvalResult["judge"];
  /** How often the embedding stage agreed with the labelled statements; null when it was not measured. */
  embeddingAgreement: ExplanationEvalResult["embeddingAgreement"] | null;
  /** The AI calls of the run, summed from the telemetry lines written beside the record. */
  ai: AiCallTotals;
}

export function buildExplanationRecord({ result, date, versions, profile, dataset, ai }: ExplanationRecordInput): ExplanationRunRecord {
  return {
    schemaVersion: EXPLANATION_RECORD_SCHEMA_VERSION,
    task: "explanation",
    date: date.toISOString(),
    versions,
    provider: result.providerId,
    model: result.model,
    measuresModel: !result.fake,
    transport: result.transport,
    promptVersion: result.promptVersion,
    runsPerPosting: result.runsPerPosting,
    requests: result.requests,
    profile,
    dataset,
    schemaValidity: result.schemaValidity,
    unsupportedStatements: result.statements,
    scoreSpread: result.scoreSpread ?? null,
    ratingAgreement: result.ratingAgreement,
    judge: result.judge,
    embeddingAgreement: result.embeddingAgreement ?? null,
    ai,
  };
}
