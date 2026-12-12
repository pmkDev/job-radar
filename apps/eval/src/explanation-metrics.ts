import type { StatementStatus } from "@job-radar/core";

/**
 * How one explanation request ended: the first answer followed the schema (`valid`), only the repair attempt did
 * (`repaired`), or neither did and the request failed (`failed`).
 */
export type ExplanationOutcome = "valid" | "repaired" | "failed";

/** The share of requests whose first answer followed the schema; a repaired answer does not count as valid. Undefined without requests. */
export function schemaValidityRate(outcomes: readonly ExplanationOutcome[]): number | undefined {
  if (outcomes.length === 0) return undefined;
  return outcomes.filter((outcome) => outcome === "valid").length / outcomes.length;
}

/**
 * The share of statements whose quote is not in the posting or whose fact is not in the profile (the target is zero).
 * A statement the skill and synonym list cannot decide (`unchecked`) is not counted as unsupported. Undefined without statements.
 */
export function unsupportedStatementRate(statuses: readonly StatementStatus[]): number | undefined {
  if (statuses.length === 0) return undefined;
  return statuses.filter((status) => status === "unsupported").length / statuses.length;
}

/** How far the scores of repeated runs of one posting lie apart, over all postings. */
export interface ScoreSpread {
  /** The postings with at least two scores. */
  postings: number;
  /** The mean over postings of highest minus lowest score. */
  mean: number;
  /** The largest highest-minus-lowest score of any posting. */
  max: number;
}

/**
 * The spread of the scores (0 to 100) over repeated runs of the same posting: per posting the highest score minus the
 * lowest, then the mean and the maximum over postings. A posting with fewer than two scores says nothing about
 * consistency and is left out. Undefined when no posting has two scores.
 */
export function scoreSpread(scoresPerPosting: readonly (readonly number[])[]): ScoreSpread | undefined {
  const ranges = scoresPerPosting.filter((scores) => scores.length >= 2).map((scores) => Math.max(...scores) - Math.min(...scores));
  if (ranges.length === 0) return undefined;
  return { postings: ranges.length, mean: ranges.reduce((sum, range) => sum + range, 0) / ranges.length, max: Math.max(...ranges) };
}
