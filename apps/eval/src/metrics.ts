import { JobRadarError, type Rating } from "@job-radar/core";

/**
 * How the 0 to 3 rating scale maps to the two questions the evaluation asks. This is the one place that says it:
 * a rating of 2 or 3 is "interesting" (it counts as a hit in Recall, Precision and MRR), and only a rating of 3 is
 * "clearly fitting" (the success target asks that none of those is missing from the top 100).
 */
export const RATING_MAPPING = { interesting: 2, clearlyFitting: 3 } as const;

export const isInteresting = (rating: Rating): boolean => rating >= RATING_MAPPING.interesting;

export const isClearlyFitting = (rating: Rating): boolean => rating >= RATING_MAPPING.clearlyFitting;

/** The ratings of one variant's postings, by posting id. */
export type Judgments = ReadonlyMap<string, Rating>;

/** Posting ids, best first. The order is the stage's; the metrics never reorder it. */
export type Ranking = readonly string[];

/** A posting that is not in the judgments counts as rated 0. A posting that occurs twice counts at its first place only. */
function topK(ranking: Ranking, k: number): string[] {
  assertK(k);
  return [...new Set(ranking)].slice(0, k);
}

function assertK(k: number): void {
  if (!Number.isInteger(k) || k < 1) throw new JobRadarError("INVALID_OPTION", `K must be a whole number of 1 or more, not ${k}`);
}

function countInteresting(judgments: Judgments): number {
  return [...judgments.values()].filter(isInteresting).length;
}

/** The share of the interesting postings that are in the top K. Undefined when no posting is interesting. */
export function recallAtK(ranking: Ranking, judgments: Judgments, k: number): number | undefined {
  const total = countInteresting(judgments);
  if (total === 0) return undefined;
  return topK(ranking, k).filter((id) => isInteresting(judgments.get(id) ?? 0)).length / total;
}

/** The share of the K places that hold an interesting posting. A list shorter than K leaves the missing places empty, so they count as misses. */
export function precisionAtK(ranking: Ranking, judgments: Judgments, k: number): number {
  return topK(ranking, k).filter((id) => isInteresting(judgments.get(id) ?? 0)).length / k;
}

/**
 * Normalised discounted cumulative gain: the gain of a posting is its rating (0 to 3), discounted by log2(place + 1),
 * divided by the best possible sum over all rated postings. Undefined when no posting has a rating above 0.
 */
export function ndcgAtK(ranking: Ranking, judgments: Judgments, k: number): number | undefined {
  const dcg = (gains: readonly number[]): number => gains.reduce((sum, gain, index) => sum + gain / Math.log2(index + 2), 0);
  assertK(k);
  const ideal = dcg([...judgments.values()].sort((a, z) => z - a).slice(0, k));
  if (ideal === 0) return undefined;
  return dcg(topK(ranking, k).map((id) => judgments.get(id) ?? 0)) / ideal;
}

/** 1 divided by the place of the first interesting posting; 0 when the ranking holds none. Averaged over variants this is MRR. */
export function reciprocalRank(ranking: Ranking, judgments: Judgments): number {
  const place = [...new Set(ranking)].findIndex((id) => isInteresting(judgments.get(id) ?? 0));
  return place === -1 ? 0 : 1 / (place + 1);
}

/** The rated-3 postings that are not in the top K. */
export function clearlyFittingMissing(ranking: Ranking, judgments: Judgments, k: number): string[] {
  const inTop = new Set(topK(ranking, k));
  return [...judgments].filter(([id, rating]) => isClearlyFitting(rating) && !inTop.has(id)).map(([id]) => id);
}

/** The mean of the defined values; undefined when there are none. */
export function meanOf(values: readonly (number | undefined)[]): number | undefined {
  const defined = values.filter((value): value is number => value !== undefined);
  return defined.length === 0 ? undefined : defined.reduce((sum, value) => sum + value, 0) / defined.length;
}
