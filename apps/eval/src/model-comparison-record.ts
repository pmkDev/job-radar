import { buildRunRecord, runFileStem, type RunRecord, type RunRecordInput } from "./run-record.js";
import type { CandidateRun, ModelComparison } from "./model-comparison.js";

export const COMPARISON_RECORD_SCHEMA_VERSION = 1;

/** One model of a comparison: what it was and the run record of its search and test measurement. */
export interface ComparedModelRecord {
  id: string;
  /** The full commit of the weights. */
  revision: string;
  textPrefix: string;
  embeddingModel: string;
  /** The run record of this model, the same one a single parameter-search run leaves. */
  run: RunRecord;
}

/**
 * What a comparison leaves behind: the date, the stage, the dataset's counts and hash, the models with their commits and
 * run records, and the decision. No posting, title, text or company of the dataset.
 */
export interface ComparisonRecord {
  schemaVersion: typeof COMPARISON_RECORD_SCHEMA_VERSION;
  /** ISO 8601, UTC. */
  date: string;
  stage: ModelComparison["stage"];
  /** True when the models were fake hashing models (no weights): the numbers test the comparison and decide nothing. */
  fakeModels: boolean;
  dataset: RunRecordInput["dataset"];
  models: ComparedModelRecord[];
  decision: { defaultId: string; better: string; basis: ModelComparison["basis"]; changesDefault: boolean };
}

export type ComparisonRecordInput = Omit<RunRecordInput, "result" | "search"> & { comparison: ModelComparison; fakeModels: boolean };

const runRecordOf = (candidate: CandidateRun, { date, versions, profile, dataset, ai }: ComparisonRecordInput): RunRecord =>
  buildRunRecord({ result: candidate.run.test, date, versions, profile, dataset, search: candidate.run, ai });

export function buildComparisonRecord(input: ComparisonRecordInput): ComparisonRecord {
  const { comparison, date, dataset } = input;
  return {
    schemaVersion: COMPARISON_RECORD_SCHEMA_VERSION,
    date: date.toISOString(),
    stage: comparison.stage,
    fakeModels: input.fakeModels,
    dataset,
    models: comparison.candidates.map((candidate) => ({ id: candidate.id, revision: candidate.revision, textPrefix: candidate.textPrefix, embeddingModel: candidate.embeddingModel, run: runRecordOf(candidate, input) })),
    decision: { defaultId: comparison.defaultId, better: comparison.better, basis: comparison.basis, changesDefault: comparison.changesDefault },
  };
}

/** A model id as a file name part: lower case letters and digits, safe on every file system. */
const slug = (id: string): string => id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The file name of a comparison's summary record. */
export const comparisonFileName = (record: Pick<ComparisonRecord, "date" | "stage">): string => `${runFileStem({ date: record.date, stage: record.stage, search: true })}-compare.json`;

/** The file name of one model's run record in a comparison: the comparison's stem and the model. */
export const comparedModelFileName = (record: Pick<ComparisonRecord, "date" | "stage">, model: Pick<ComparedModelRecord, "id">): string => `${runFileStem({ date: record.date, stage: record.stage, search: true })}-compare-${slug(model.id)}.json`;
