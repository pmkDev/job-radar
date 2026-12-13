import type { AiCallTotals } from "@job-radar/core";
import { RATING_MAPPING } from "./metrics.js";
import { SUCCESS_TARGET, type EvalResult, type Metrics, type RankingMetrics, type StageModel, type VariantResult } from "./evaluate.js";
import type { SearchRun } from "./search.js";

export const RUN_RECORD_SCHEMA_VERSION = 1;

/** The versions a run depends on, so that two records can be compared. */
export interface RunVersions {
  /** The version of this app. */
  evalApp: string;
  node: string;
  /** `LABEL_SCHEMA_VERSION` and `PROFILE_SCHEMA_VERSION` of the core. */
  labelSchema: number;
  profileSchema: number;
}

export interface RunRecordInput {
  result: EvalResult;
  date: Date;
  versions: RunVersions;
  profile: { profileId: string; profileVersion: number };
  /** Counts and a hash of the dataset file, never its content. */
  dataset: { labels: number; postings: number; sha256: string };
  /** Set for a parameter search; `result` is then the test set measurement with the chosen parameters. */
  search?: SearchRun | undefined;
  /** The calls, tokens and estimated cost of the run, added up from its telemetry records. */
  ai: AiCallTotals;
  /** The cost ceiling of a run that used real models, in USD; left out for a run with fake models only. */
  costCeilingUsd?: number | undefined;
}

/** What a parameter search leaves in the record: the split rule, the space, the chosen parameters and the training metrics. */
export interface SearchRecord {
  split: { rule: SearchRun["rule"]; trainLabels: number; testLabels: number };
  objective: string;
  space: SearchRun["dimensions"];
  candidates: number;
  chosen: SearchRun["chosen"];
  train: { variants: VariantResult[]; mean: Metrics };
}

/**
 * What one run leaves behind: when, with what versions, models and prompts, and the metrics. It holds no posting,
 * title, text or company of the dataset, only counts and the variant ids of the profile. A matching stage that uses
 * no AI model (BM25) has no models, prompt version or embedding model; the dense stage records its embedding model.
 */
export interface RunRecord {
  schemaVersion: typeof RUN_RECORD_SCHEMA_VERSION;
  /** ISO 8601, UTC. */
  date: string;
  stage: EvalResult["stage"];
  versions: RunVersions;
  /** The models of the AI stages: the reranker's, for the reranked stages (a fake model name until real providers are wired in); none for the others. */
  models: string[];
  /** Every stage of the run that uses a model, marked real or fake, with the provider and the model's pinned id (the browser model with the first 12 digits of its commit). Empty for BM25 alone. */
  stageModels: StageModel[];
  /** The hard cost ceiling of a run with real models, in USD; null for a run with fake models only. */
  costCeilingUsd: number | null;
  /** The version of the reranking prompt for the reranked stages, null for the others. */
  promptVersion: string | null;
  /** What the reranking stage did: its requests, failed ones and repairs, summed over the variants; null for the stages without it. */
  reranking: { sent: number; batches: number; failedBatches: number; repairedBatches: number } | null;
  embeddingModel: string | null;
  profile: { profileId: string; profileVersion: number };
  queryBuilder: string;
  bm25: { k1: number; b: number };
  /** The constant of the Reciprocal Rank Fusion; null for the stages that do not fuse. */
  fusion: { constant: number } | null;
  /** The settings of the dense stage (also set for the fused stages); null for the stages that rank with BM25 alone. */
  dense: { chunkSize: number; chunkOverlap: number; bestChunks: number } | null;
  ks: EvalResult["ks"];
  ratingMapping: typeof RATING_MAPPING;
  successTarget: typeof SUCCESS_TARGET;
  dataset: RunRecordInput["dataset"];
  /** The metrics of the run. For a parameter search these are the test set metrics; the training metrics are under `search`. */
  variants: VariantResult[];
  mean: Metrics;
  /** For the fused stages: BM25, dense and fused (and reranked) measured side by side (`variants` and `mean` are the stage's own entry); null otherwise. */
  rankings: RankingMetrics[] | null;
  /** The split rule and the chosen parameters of a parameter search; null for a plain run. */
  search: SearchRecord | null;
  /** The AI calls of the whole run (for a parameter search every evaluation of it), summed from the telemetry lines written beside the record. The fake models report token counts but have no price, so the cost is unknown (`unknownCostCalls`) until real providers are wired in. */
  ai: AiCallTotals;
}

export function buildRunRecord({ result, date, versions, profile, dataset, search, ai, costCeilingUsd }: RunRecordInput): RunRecord {
  return {
    schemaVersion: RUN_RECORD_SCHEMA_VERSION,
    date: date.toISOString(),
    stage: result.stage,
    versions,
    models: result.reranking === undefined ? [] : [result.reranking.model],
    stageModels: result.models,
    costCeilingUsd: costCeilingUsd ?? null,
    promptVersion: result.reranking?.promptVersion ?? null,
    reranking: result.reranking === undefined ? null : { sent: result.reranking.sent, batches: result.reranking.batches, failedBatches: result.reranking.failedBatches, repairedBatches: result.reranking.repairedBatches },
    embeddingModel: result.dense?.embeddingModel ?? null,
    profile: { profileId: profile.profileId, profileVersion: profile.profileVersion },
    queryBuilder: result.queryBuilder,
    bm25: result.bm25,
    fusion: result.fusion === undefined ? null : { constant: result.fusion.constant },
    dense: result.dense === undefined ? null : { chunkSize: result.dense.chunkSize, chunkOverlap: result.dense.chunkOverlap, bestChunks: result.dense.bestChunks },
    ks: result.ks,
    ratingMapping: RATING_MAPPING,
    successTarget: SUCCESS_TARGET,
    dataset,
    variants: result.variants,
    mean: result.mean,
    rankings: result.rankings ?? null,
    ai,
    search:
      search === undefined
        ? null
        : {
            split: { rule: search.rule, trainLabels: search.trainLabels, testLabels: search.testLabels },
            objective: search.objective,
            space: search.dimensions,
            candidates: search.candidates,
            chosen: search.chosen,
            train: { variants: search.train.variants, mean: search.train.mean },
          },
  };
}

/** The file name without extension of a run's files: the date, the stage and "-search" for a parameter search, safe on every file system. */
export function runFileStem(run: { date: string; stage: string; search: boolean }): string {
  return `${run.date.replace(/[:.]/g, "-")}-${run.stage.replace(/[^a-z0-9]+/g, "-")}${run.search ? "-search" : ""}`;
}

/** The file name of a record. */
export function runRecordFileName(record: Pick<RunRecord, "date" | "stage" | "search">): string {
  return `${runFileStem({ ...record, search: record.search !== null })}.json`;
}

/** The file name of the telemetry lines of the same run, next to its record. */
export function runTelemetryFileName(run: { date: string; stage: string; search: boolean }): string {
  return `${runFileStem(run)}.telemetry.jsonl`;
}
