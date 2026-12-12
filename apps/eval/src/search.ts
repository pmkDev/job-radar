import { JobRadarError, QUERY_BUILDERS, type AiTelemetrySink, type Embedder, type LabelDataset, type Profile, type QueryBuilderName } from "@job-radar/core";
import { DEFAULT_KS, evaluateDataset, type EvalKs, type EvalOptions, type EvalResult, type EvalStage } from "./evaluate.js";
import { splitDataset, SPLIT_RULE, type DatasetSplit, type SplitRule } from "./split.js";

export type ParameterValue = number | string;

/** One point of the search space: a value for every declared parameter. */
export type Candidate = Readonly<Record<string, ParameterValue>>;

/** A parameter and the values the search tries. */
export interface SearchDimension {
  name: string;
  values: readonly ParameterValue[];
}

/** What a stage lets the search vary, and how a candidate becomes the options of a run. */
export interface SearchSpace {
  dimensions: readonly SearchDimension[];
  optionsOf: (candidate: Candidate) => Pick<EvalOptions, "bm25" | "queryBuilder" | "dense" | "fusion">;
}

const numberOf = (candidate: Candidate, name: string): number => {
  const value = candidate[name];
  if (typeof value !== "number") throw new JobRadarError("INVALID_CONFIG", `The search candidate has no number for "${name}"`);
  return value;
};

const queryBuilderOf = (candidate: Candidate): QueryBuilderName => {
  const found = QUERY_BUILDERS.find((name) => name === candidate["queryBuilder"]);
  if (found === undefined) throw new JobRadarError("INVALID_CONFIG", `The search candidate has no query builder, expected one of ${QUERY_BUILDERS.join(", ")}`);
  return found;
};

/** BM25 and its query builder: both BM25 parameters and the query builder. The defaults (1.2, 0.75) are part of the grid. */
const BM25_SPACE: SearchSpace = {
  dimensions: [
    { name: "k1", values: [0.6, 0.9, 1.2, 1.6, 2] },
    { name: "b", values: [0.25, 0.5, 0.75, 0.9] },
    { name: "queryBuilder", values: QUERY_BUILDERS },
  ],
  optionsOf: (candidate) => ({ bm25: { k1: numberOf(candidate, "k1"), b: numberOf(candidate, "b") }, queryBuilder: queryBuilderOf(candidate) }),
};

/**
 * The dense stage: the chunk size in words (so that a posting is one chunk or several), the overlap of the chunks, how
 * many best chunks make a posting's score, and the query builder.
 */
const DENSE_SPACE: SearchSpace = {
  dimensions: [
    { name: "chunkSize", values: [40, 80, 160, 320] },
    { name: "chunkOverlap", values: [0, 20] },
    { name: "bestChunks", values: [1, 2, 3] },
    { name: "queryBuilder", values: QUERY_BUILDERS },
  ],
  optionsOf: (candidate) => ({
    dense: { chunking: { size: numberOf(candidate, "chunkSize"), overlap: numberOf(candidate, "chunkOverlap") }, bestChunks: numberOf(candidate, "bestChunks") },
    queryBuilder: queryBuilderOf(candidate),
  }),
};

/**
 * The fusion of BM25 and dense: the constant of the Reciprocal Rank Fusion and the query builder both stages share.
 * BM25 and dense run with their defaults here; tune them on their own stages first.
 */
const FUSED_SPACE: SearchSpace = {
  dimensions: [
    { name: "fusionConstant", values: [1, 10, 30, 60, 100] },
    { name: "queryBuilder", values: QUERY_BUILDERS },
  ],
  optionsOf: (candidate) => ({ fusion: { constant: numberOf(candidate, "fusionConstant") }, queryBuilder: queryBuilderOf(candidate) }),
};

/** The search space of every stage. A later stage adds its own entry with its parameters. */
export const SEARCH_SPACES: Readonly<Record<EvalStage, SearchSpace>> = {
  bm25: BM25_SPACE,
  "hard-filters+bm25": BM25_SPACE,
  dense: DENSE_SPACE,
  "hard-filters+dense": DENSE_SPACE,
  fused: FUSED_SPACE,
  "hard-filters+fused": FUSED_SPACE,
  reranked: FUSED_SPACE,
  "hard-filters+reranked": FUSED_SPACE,
};

/** Every combination of the dimensions' values; the first dimension changes slowest. Deterministic. */
export function enumerateCandidates(space: SearchSpace): Candidate[] {
  let candidates: Candidate[] = [{}];
  for (const dimension of space.dimensions) {
    candidates = candidates.flatMap((candidate) => dimension.values.map((value) => ({ ...candidate, [dimension.name]: value })));
  }
  return candidates;
}

/** The metric the search maximises: nDCG at the K of the run, averaged over the variants of the training set. */
export const SEARCH_OBJECTIVE = "mean nDCG" as const;

/** A candidate beats the best so far only by more than this, so that a rounding difference never decides. */
const IMPROVEMENT_EPSILON = 1e-12;

export interface SearchOptions {
  stage: EvalStage;
  ks?: EvalKs;
  /** The embedding model of the dense stages; the runner's fake model when left out. */
  embedder?: Embedder;
  /** Receives the AI call records of every evaluation of the search. */
  telemetry?: AiTelemetrySink;
}

export interface SearchOutcome {
  chosen: Candidate;
  /** The mean nDCG of the chosen candidate on the training set. */
  objective: number;
  /** How many candidates were tried. */
  candidates: number;
  /** The training set measured with the chosen candidate. */
  train: EvalResult;
}

/**
 * Tries every candidate of the stage's search space on the training set and returns the one with the best mean nDCG;
 * on a tie the earlier candidate of the grid wins. It receives the training labels only, so it cannot read a label of
 * the test set.
 */
export async function searchParameters(train: LabelDataset, profile: Profile, options: SearchOptions): Promise<SearchOutcome> {
  const space = SEARCH_SPACES[options.stage];
  const ks = options.ks ?? DEFAULT_KS;
  const candidates = enumerateCandidates(space);
  let best: { candidate: Candidate; objective: number; result: EvalResult } | undefined;
  for (const candidate of candidates) {
    const result = await evaluateDataset(train, profile, { stage: options.stage, ks, ...(options.embedder === undefined ? {} : { embedder: options.embedder }), ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }), ...space.optionsOf(candidate) });
    const objective = result.mean.ndcg;
    if (objective !== undefined && (best === undefined || objective > best.objective + IMPROVEMENT_EPSILON)) best = { candidate, objective, result };
  }
  if (best === undefined) throw new JobRadarError("INVALID_CONFIG", "The training set has no posting rated above 0 in any variant, so there is nothing to search on");
  return { chosen: best.candidate, objective: best.objective, candidates: candidates.length, train: best.result };
}

export interface SearchRun {
  rule: SplitRule;
  trainLabels: number;
  testLabels: number;
  dimensions: readonly SearchDimension[];
  objective: typeof SEARCH_OBJECTIVE;
  chosen: Candidate;
  /** How many candidates were tried. */
  candidates: number;
  train: EvalResult;
  test: EvalResult;
}

/** Searches on the training part of a split and measures the chosen candidate once on the test part. */
export async function searchOnSplit(split: DatasetSplit, profile: Profile, options: SearchOptions): Promise<SearchRun> {
  if (split.test.labels.length === 0) throw new JobRadarError("INVALID_CONFIG", "The dataset is too small to split: the test set would be empty");
  const ks = options.ks ?? DEFAULT_KS;
  const outcome = await searchParameters(split.train, profile, { ...options, ks });
  const space = SEARCH_SPACES[options.stage];
  const test = await evaluateDataset(split.test, profile, { stage: options.stage, ks, ...(options.embedder === undefined ? {} : { embedder: options.embedder }), ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }), ...space.optionsOf(outcome.chosen) });
  return {
    rule: SPLIT_RULE,
    trainLabels: split.train.labels.length,
    testLabels: split.test.labels.length,
    dimensions: space.dimensions,
    objective: SEARCH_OBJECTIVE,
    chosen: outcome.chosen,
    candidates: outcome.candidates,
    train: outcome.train,
    test,
  };
}

/** Splits the dataset by the fixed rule, searches the parameters on the training set and reports the test set. */
export async function searchAndMeasure(dataset: LabelDataset, profile: Profile, options: SearchOptions): Promise<SearchRun> {
  return searchOnSplit(splitDataset(dataset), profile, options);
}
