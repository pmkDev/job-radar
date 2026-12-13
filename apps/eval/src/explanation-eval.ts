import type { ModelTransport } from "./eval-provider.js";
import {
  EXPLANATION_ANSWER_SCHEMA_VERSION,
  EXPLANATION_PROMPT_VERSION,
  explainFit,
  instrumentAiProvider,
  JobRadarError,
  type AiCallRecord,
  type AiProvider,
  type FitExplanation,
  type AiTelemetrySink,
  type Embedder,
  type JudgeStage,
  type StatementStatus,
  type StructuredRequest,
} from "@job-radar/core";
import { calibrateJudge, embeddingAgreement, type EmbeddingAgreement, type JudgeCalibrationResult } from "./judge-calibration.js";
import { EXPLANATION_RUNS, type ExplanationEvalDataset, type ScriptedAnswer } from "./explanation-dataset.js";
import { rankAgreement, schemaValidityRate, scoreSpread, unsupportedStatementRate, type ExplanationOutcome, type RankAgreement, type ScoredLabel, type ScoreSpread } from "./explanation-metrics.js";

/** The name of the fake explanation model; a change to how it answers changes the name, so that records of different scriptings are not compared. */
export const FAKE_EXPLAINER_MODEL = "fake-explainer-v1";

/** The language of the UI the evals ask the explanation in. */
const EVAL_UI_LANGUAGE = "en";

/**
 * A fake explanation model for the runner, with no network and no cost: it gives the scripted answers of one run, in
 * order, and fails with `UNEXPECTED_RESPONSE` when asked more often than scripted. Its token counts are a deterministic
 * stand-in for a real model's (about four characters per token), so that the telemetry has tokens to add up.
 */
export function fakeExplainerProvider(answers: readonly ScriptedAnswer[], id = "fake-explainer"): AiProvider {
  const queue = answers.map((answer) => (typeof answer === "string" ? answer : JSON.stringify(answer)));
  return {
    id,
    capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false },
    async generateStructured(request: StructuredRequest) {
      const text = queue.shift();
      if (text === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "The fake explainer has no scripted answer left");
      return { text, usage: { inputTokens: Math.ceil(request.prompt.length / 4), outputTokens: Math.ceil(text.length / 4) } };
    },
  };
}

/** What one run of the explanation task asks: the fake explainer with the dataset's scripted answers, or a real model. */
export interface ExplanationModel {
  /** `fake-explainer` or a real provider's id such as `anthropic`. */
  providerId: string;
  model: string;
  /** True for the fake explainer: its numbers guard the checks, they do not measure a model. */
  fake: boolean;
  /** How the model is reached: `api`, `claude-code` (not comparable 1:1 with an API run) or `fake`. */
  transport: ModelTransport;
  /** The provider for one request: the fake one gives the scripted answers of the run, a real one is shared. */
  providerFor(answers: readonly ScriptedAnswer[]): AiProvider;
}

/** The fake explainer: gives the scripted answers of every run. */
export function fakeExplanationModel(): ExplanationModel {
  return { providerId: "fake-explainer", model: FAKE_EXPLAINER_MODEL, fake: true, transport: "fake", providerFor: fakeExplainerProvider };
}

/** The judge of a run: the model it is named by and a provider for each use, so that a scripted fake answers the calibration and the explanation runs separately. */
export interface EvalJudge {
  model: string;
  provider: () => AiProvider;
  /** How the judge is reached: `api`, `claude-code` (not comparable 1:1 with an API run) or `fake`. */
  transport?: ModelTransport;
}

export interface ExplanationEvalOptions {
  /** Receives one record per explanation request, like the app's telemetry sink. */
  telemetry?: AiTelemetrySink;
  /** Who answers; the fake explainer when absent. */
  explainer?: ExplanationModel;
  /** The judge to calibrate against the statements. Without one (or without statements) the judge is off. */
  judge?: EvalJudge;
  /** The embedding stage of the explanations; without it no statement is borderline and the judge has nothing to decide. */
  embedder?: Embedder;
  /** The embedding model whose statuses are compared with the labelled statements; the run's own `embedder` when absent. */
  statementEmbedder?: Embedder;
  /** The date of the calibration record. */
  date?: Date;
}

/** What the judge did in the run: off with the reason, or calibrated against the labelled statements. */
export type JudgeEvalResult = { state: "off"; reason: string } | { state: "measured"; calibration: JudgeCalibrationResult; transport?: ModelTransport };

const JUDGE_STAGE_LIMIT_USD = 1;

/** What the explanation task measured. Counts and numbers only: no posting, quote or statement text. */
export interface ExplanationEvalResult {
  providerId: string;
  model: string;
  /** True when the fake explainer answered: the numbers then measure no model. */
  fake: boolean;
  /** How the model is reached: `api`, `claude-code` (not comparable 1:1 with an API run) or `fake`. */
  transport: ModelTransport;
  promptVersion: string;
  /** The version of the model's answer schema. */
  answerSchemaVersion: number;
  runsPerPosting: number;
  postings: number;
  /** Requests made: postings times runs. */
  requests: number;
  schemaValidity: { rate: number | undefined; valid: number; repaired: number; failed: number };
  /** The statements of the verdicts that were answered (met must-haves and met nice-to-haves, every run). */
  statements: { total: number; supported: number; similar: number; unchecked: number; unsupported: number; unsupportedRate: number | undefined };
  scoreSpread: ScoreSpread | undefined;
  /** Agreement of the score with the user's ratings (rank correlation), over all labelled postings and per variant, in the order of the profile's variants. */
  ratingAgreement: { overall: RankAgreement; variants: { variantId: string; agreement: RankAgreement }[] };
  /** The judge's agreement with the labelled statements (Cohen's kappa) and whether its verdicts count in this run. */
  judge: JudgeEvalResult;
  /** How often the embedding stage's statuses agree with the labelled statements; undefined without an embedder or statements. */
  embeddingAgreement: EmbeddingAgreement | undefined;
}

/**
 * Asks the explanation task for every posting of the dataset three times, with a fake provider that gives the scripted
 * answers, and measures the schema validity (first answers that followed the schema), the share of unsupported
 * statements and the spread of the score over the runs of a posting. The mean score of each posting that has a rating is compared with the
 * rating by rank correlation, over all postings and per variant. With labelled statements and a judge, the judge is first
 * calibrated against the labels (Cohen's kappa); the explanations use its verdicts for borderline statements only when
 * the kappa reaches the threshold, so below it no metric depends on a judge verdict. A request whose answers never follow the schema
 * counts as `failed` and adds no statements and no score. Any other failure (for example an exhausted script) is thrown.
 */
export async function evaluateExplanations({ cases, profile, statements }: ExplanationEvalDataset, options: ExplanationEvalOptions = {}): Promise<ExplanationEvalResult> {
  const explainer = options.explainer ?? fakeExplanationModel();
  const { judge, embedder } = options;
  const judgeResult: JudgeEvalResult =
    judge === undefined ? { state: "off", reason: "no judge was given" } : statements === undefined ? { state: "off", reason: "the dataset has no labelled statements" } : { state: "measured", calibration: await calibrateJudge(judge.provider(), judge.model, statements, options.date ?? new Date()), ...(judge.transport === undefined ? {} : { transport: judge.transport }) };
  // The judge is part of the explanation runs only when its verdicts count; otherwise it is not passed and makes no call.
  const judgeStage: JudgeStage | undefined =
    judge !== undefined && judgeResult.state === "measured" && judgeResult.calibration.counted
      ? { provider: judge.provider(), setting: { provider: "ollama", model: judge.model, enabled: true, costLimitUsd: JUDGE_STAGE_LIMIT_USD }, calibration: "calibrated" }
      : undefined;
  const outcomes: ExplanationOutcome[] = [];
  const statuses: StatementStatus[] = [];
  const scoresPerPosting: number[][] = [];
  const labelled: { variantId: string; label: ScoredLabel }[] = [];
  for (const entry of cases) {
    const variant = profile.variants.find((candidate) => candidate.id === entry.variantId);
    if (variant === undefined) throw new JobRadarError("INVALID_CONFIG", `The profile has no variant "${entry.variantId}"`);
    const scores: number[] = [];
    for (const answers of entry.runs) {
      let call: AiCallRecord | undefined;
      const sink: AiTelemetrySink = {
        record(record) {
          call = record;
          options.telemetry?.record(record);
        },
      };
      const provider = instrumentAiProvider(explainer.providerFor(answers), sink, { task: "explanation", promptVersion: EXPLANATION_PROMPT_VERSION });
      let verdict: FitExplanation;
      try {
        verdict = await explainFit(provider, { model: explainer.model, variant, master: profile.master, posting: entry.posting, uiLanguage: EVAL_UI_LANGUAGE, ...(embedder ? { similarity: { embedder } } : {}), ...(judgeStage ? { judge: judgeStage } : {}) });
      } catch (error) {
        if (!(error instanceof JobRadarError && error.code === "INVALID_MODEL_OUTPUT")) throw error;
        outcomes.push("failed");
        continue;
      }
      // One request is one telemetry record; its schema failures say whether the first answer was valid.
      if (call === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "The explanation request left no telemetry record");
      outcomes.push(call.schemaFailures > 0 ? "repaired" : "valid");
      scores.push(verdict.score);
      statuses.push(...[...verdict.mustHavesMet, ...verdict.niceToHavesMet].map((statement) => statement.status));
    }
    scoresPerPosting.push(scores);
    // A posting is labelled when it has a rating; the score it is compared with is the mean over its answered runs.
    if (entry.rating !== undefined && scores.length > 0) labelled.push({ variantId: entry.variantId, label: { rating: entry.rating, score: scores.reduce((sum, score) => sum + score, 0) / scores.length } });
  }
  const count = (status: StatementStatus): number => statuses.filter((candidate) => candidate === status).length;
  const countOutcome = (outcome: ExplanationOutcome): number => outcomes.filter((candidate) => candidate === outcome).length;
  return {
    providerId: explainer.providerId,
    model: explainer.model,
    fake: explainer.fake,
    transport: explainer.transport,
    promptVersion: EXPLANATION_PROMPT_VERSION,
    answerSchemaVersion: EXPLANATION_ANSWER_SCHEMA_VERSION,
    runsPerPosting: EXPLANATION_RUNS,
    postings: cases.length,
    requests: outcomes.length,
    schemaValidity: { rate: schemaValidityRate(outcomes), valid: countOutcome("valid"), repaired: countOutcome("repaired"), failed: countOutcome("failed") },
    statements: { total: statuses.length, supported: count("supported"), similar: count("similar"), unchecked: count("unchecked"), unsupported: count("unsupported"), unsupportedRate: unsupportedStatementRate(statuses) },
    scoreSpread: scoreSpread(scoresPerPosting),
    ratingAgreement: {
      overall: rankAgreement(labelled.map((entry) => entry.label)),
      variants: profile.variants
        .filter((variant) => cases.some((entry) => entry.variantId === variant.id))
        .map((variant) => ({ variantId: variant.id, agreement: rankAgreement(labelled.filter((entry) => entry.variantId === variant.id).map((entry) => entry.label)) })),
    },
    judge: judgeResult,
    embeddingAgreement: (options.statementEmbedder ?? embedder) !== undefined && statements !== undefined ? await embeddingAgreement((options.statementEmbedder ?? embedder) as Embedder, statements) : undefined,
  };
}
