import { cosineSimilarity } from "./vector-store.js";
import { JobRadarError } from "./errors.js";
import type { Embedder } from "./dense.js";

/**
 * The two thresholds of the embedding stage of the evidence check, on the cosine similarity of a claim and its quote.
 * They are settings, not constants of the code: `version` is raised whenever a value changes, so that a report or a
 * stored verdict can say which values decided.
 */
export interface SimilarityThresholds {
  /** Raised with every change of `upper` or `lower`. */
  version: number;
  /** A similarity at or above it makes the statement "similar". */
  upper: number;
  /** A similarity below it makes the statement "unsupported"; from it up to `upper` (not including) the statement is borderline. */
  lower: number;
}

/**
 * The provisional defaults. Embedding models differ in how their cosines are spread (the default browser model scores
 * even unrelated short texts high), so these two numbers are a first guess to be replaced once the judge stage has a
 * labelled set of statements to calibrate them on.
 */
export const DEFAULT_SIMILARITY_THRESHOLDS: SimilarityThresholds = { version: 1, upper: 0.88, lower: 0.78 };

/** What the embedding stage says about one statement. */
export type SimilarityVerdict = "similar" | "unsupported" | "borderline";

/** Checks the thresholds: both in -1 to 1 and `lower` not above `upper`. Fails with `INVALID_OPTION`. */
export function checkSimilarityThresholds(thresholds: SimilarityThresholds): SimilarityThresholds {
  const { upper, lower, version } = thresholds;
  const inRange = (value: number) => Number.isFinite(value) && value >= -1 && value <= 1;
  if (!inRange(upper) || !inRange(lower)) throw new JobRadarError("INVALID_OPTION", "The similarity thresholds must be numbers from -1 to 1");
  if (lower > upper) throw new JobRadarError("INVALID_OPTION", "The lower similarity threshold must not be above the upper one");
  if (!Number.isInteger(version) || version < 1) throw new JobRadarError("INVALID_OPTION", "The similarity thresholds need a version of 1 or more");
  return thresholds;
}

/** At or above `upper`: similar. Below `lower`: unsupported. Otherwise borderline. A value exactly on a threshold counts as above it. */
export function similarityVerdict(similarity: number, { upper, lower }: SimilarityThresholds): SimilarityVerdict {
  if (similarity >= upper) return "similar";
  if (similarity < lower) return "unsupported";
  return "borderline";
}

/**
 * The verdict of the embedding stage for each pair of claim and quote, in order, from one call of the embedder (none for
 * no pairs). Fails with `UNEXPECTED_RESPONSE` when the embedder returns another number of vectors than texts, and with
 * whatever the embedder fails with.
 */
export async function compareByEmbedding(embedder: Embedder, pairs: readonly { claim: string; quote: string }[], thresholds: SimilarityThresholds): Promise<SimilarityVerdict[]> {
  if (pairs.length === 0) return [];
  const vectors = await embedder.embed(pairs.flatMap(({ claim, quote }) => [claim, quote]));
  if (vectors.length !== pairs.length * 2) throw new JobRadarError("UNEXPECTED_RESPONSE", "The embedding model returned a different number of vectors than texts");
  return pairs.map((_, index) => similarityVerdict(cosineSimilarity(vectors[index * 2] as number[], vectors[index * 2 + 1] as number[]), thresholds));
}
