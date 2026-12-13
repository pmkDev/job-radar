import { JobRadarError, type Embedder, type LabelDataset, type Profile } from "@job-radar/core";
import { DEFAULT_KS, type EvalKs, type EvalStage, type Metrics } from "./evaluate.js";
import { searchAndMeasure, type SearchRun } from "./search.js";

/** One model in the comparison: its id and commit (what the run record names), and the embedder that runs it. */
export interface ComparisonCandidate {
  id: string;
  label: string;
  /** The commit of the weights; the pinned one for the app's model, a resolved or given one for the others. */
  revision: string;
  /** The prefix the embedder puts in front of every text, kept in the record. */
  textPrefix: string;
  embedder: Embedder;
}

/** What one candidate achieved: the parameter search on the training part of the split, and the metrics on the test part. */
export interface CandidateRun {
  id: string;
  label: string;
  revision: string;
  textPrefix: string;
  /** The embedder's model name (cache key and run record). */
  embeddingModel: string;
  run: SearchRun;
}

export interface ModelComparisonOptions {
  stage: EvalStage;
  ks?: EvalKs;
  /** The id of the model the app runs now; it wins a tie, so that a change needs a measured difference. */
  defaultId: string;
}

/** Why a model was named the better one. */
export type DecisionBasis = "mean nDCG on the test set" | "mean MRR on the test set (equal nDCG)" | "tie";

export interface ModelComparison {
  stage: EvalStage;
  ks: EvalKs;
  defaultId: string;
  candidates: CandidateRun[];
  /** The model the measurement favours. On a tie it is the default. */
  better: string;
  basis: DecisionBasis;
  /** Whether the better model is not the default, so that the default would change. */
  changesDefault: boolean;
}

/** Two numbers are equal for the decision when they differ by less than this (rounding of sums of reciprocal ranks). */
const EQUAL = 1e-9;

/** A missing nDCG (no posting rated above 0) counts as 0: a model that finds nothing is not better than one that does. */
const ndcgOf = (metrics: Metrics): number => metrics.ndcg ?? 0;

/**
 * Compares the models on one dataset: each runs the parameter search of its stage on the training part of the fixed split
 * and is measured once on the test part. The better model is the one with the higher mean nDCG on the test part; on equal
 * nDCG the higher MRR decides, and on a tie the default stays. Candidates run one after the other.
 */
export async function compareEmbeddingModels(dataset: LabelDataset, profile: Profile, candidates: readonly ComparisonCandidate[], options: ModelComparisonOptions): Promise<ModelComparison> {
  if (candidates.length < 2) throw new JobRadarError("INVALID_CONFIG", "A comparison needs at least two models");
  if (new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length) throw new JobRadarError("INVALID_CONFIG", "A comparison needs different models");
  if (!candidates.some((candidate) => candidate.id === options.defaultId)) throw new JobRadarError("INVALID_CONFIG", `The default model "${options.defaultId}" is not among the models compared`);
  const ks = options.ks ?? DEFAULT_KS;
  const runs: CandidateRun[] = [];
  for (const candidate of candidates) {
    const run = await searchAndMeasure(dataset, profile, { stage: options.stage, ks, embedder: candidate.embedder });
    runs.push({ id: candidate.id, label: candidate.label, revision: candidate.revision, textPrefix: candidate.textPrefix, embeddingModel: candidate.embedder.model, run });
  }
  const ranked = [...runs].sort((a, z) => ndcgOf(z.run.test.mean) - ndcgOf(a.run.test.mean) || z.run.test.mean.mrr - a.run.test.mean.mrr);
  const first = ranked[0] as CandidateRun;
  const second = ranked[1] as CandidateRun;
  const nDcgDiffers = Math.abs(ndcgOf(first.run.test.mean) - ndcgOf(second.run.test.mean)) >= EQUAL;
  const mrrDiffers = Math.abs(first.run.test.mean.mrr - second.run.test.mean.mrr) >= EQUAL;
  const basis: DecisionBasis = nDcgDiffers ? "mean nDCG on the test set" : mrrDiffers ? "mean MRR on the test set (equal nDCG)" : "tie";
  const better = basis === "tie" ? options.defaultId : first.id;
  return { stage: options.stage, ks, defaultId: options.defaultId, candidates: runs, better, basis, changesDefault: better !== options.defaultId };
}
