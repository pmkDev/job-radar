import { RATING_MAPPING } from "./metrics.js";
import { SUCCESS_TARGET, type EvalResult, type Metrics, type VariantResult } from "./evaluate.js";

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
}

/**
 * What one run leaves behind: when, with what versions, models and prompts, and the metrics. It holds no posting,
 * title, text or company of the dataset, only counts and the variant ids of the profile. A matching stage that uses
 * no AI model (BM25) has no models, prompt version or embedding model; later stages fill these in.
 */
export interface RunRecord {
  schemaVersion: typeof RUN_RECORD_SCHEMA_VERSION;
  /** ISO 8601, UTC. */
  date: string;
  stage: EvalResult["stage"];
  versions: RunVersions;
  models: string[];
  promptVersion: string | null;
  embeddingModel: string | null;
  profile: { profileId: string; profileVersion: number };
  queryBuilder: string;
  bm25: { k1: number; b: number };
  ks: EvalResult["ks"];
  ratingMapping: typeof RATING_MAPPING;
  successTarget: typeof SUCCESS_TARGET;
  dataset: RunRecordInput["dataset"];
  variants: VariantResult[];
  mean: Metrics;
}

export function buildRunRecord({ result, date, versions, profile, dataset }: RunRecordInput): RunRecord {
  return {
    schemaVersion: RUN_RECORD_SCHEMA_VERSION,
    date: date.toISOString(),
    stage: result.stage,
    versions,
    models: [],
    promptVersion: null,
    embeddingModel: null,
    profile: { profileId: profile.profileId, profileVersion: profile.profileVersion },
    queryBuilder: result.queryBuilder,
    bm25: result.bm25,
    ks: result.ks,
    ratingMapping: RATING_MAPPING,
    successTarget: SUCCESS_TARGET,
    dataset,
    variants: result.variants,
    mean: result.mean,
  };
}

/** The file name of a record: the date and the stage, safe on every file system. */
export function runRecordFileName(record: Pick<RunRecord, "date" | "stage">): string {
  return `${record.date.replace(/[:.]/g, "-")}-${record.stage.replace(/[^a-z0-9]+/g, "-")}.json`;
}
