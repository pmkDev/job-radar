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

/** The fewest labelled postings from which an agreement is computed; below it the report says that there are too few labels instead of showing a number. */
export const MIN_LABELS_FOR_AGREEMENT = 3;

/** One labelled posting: the user's 0-to-3 rating and the score of the explanation. */
export interface ScoredLabel {
  rating: number;
  score: number;
}

/** How well the scores of the explanation follow the user's ratings, or why that cannot be said. */
export type RankAgreement =
  | { kind: "value"; labels: number; /** Spearman's rank correlation, from -1 to 1. */ coefficient: number }
  | { kind: "too-few-labels"; labels: number; needed: number }
  /** All ratings or all scores are equal, so there is no order to compare. */
  | { kind: "no-variation"; labels: number };

/** The ranks (1 is the lowest value) of the values, tied values sharing the mean of the ranks they occupy. */
function ranksOf(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]?.value === order[start]?.value) end += 1;
    const rank = (start + end) / 2 + 1;
    for (let position = start; position <= end; position += 1) ranks[order[position]?.index ?? 0] = rank;
    start = end + 1;
  }
  return ranks;
}

/**
 * The agreement of the explanation scores with the user's ratings: Spearman's rank correlation, that is the Pearson
 * correlation of the ranks, with tied values given the mean of their ranks. Fewer than `MIN_LABELS_FOR_AGREEMENT`
 * labelled postings are too few and give no number; ratings or scores that are all equal have no order and give none
 * either.
 */
export function rankAgreement(labels: readonly ScoredLabel[]): RankAgreement {
  if (labels.length < MIN_LABELS_FOR_AGREEMENT) return { kind: "too-few-labels", labels: labels.length, needed: MIN_LABELS_FOR_AGREEMENT };
  const x = ranksOf(labels.map((label) => label.rating));
  const y = ranksOf(labels.map((label) => label.score));
  const meanX = x.reduce((sum, rank) => sum + rank, 0) / x.length;
  const meanY = y.reduce((sum, rank) => sum + rank, 0) / y.length;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  x.forEach((rank, index) => {
    const dx = rank - meanX;
    const dy = (y[index] ?? 0) - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  });
  if (varianceX === 0 || varianceY === 0) return { kind: "no-variation", labels: labels.length };
  return { kind: "value", labels: labels.length, coefficient: covariance / Math.sqrt(varianceX * varianceY) };
}
