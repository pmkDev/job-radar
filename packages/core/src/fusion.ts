import { JobRadarError } from "./errors.js";

/** The fusion constant of Reciprocal Rank Fusion that the literature uses and the pipeline starts with. */
export const DEFAULT_FUSION_CONSTANT = 60;

/** Checks the fusion constant: a finite number of 0 or more. */
export function checkFusionConstant(constant: number): number {
  if (!Number.isFinite(constant) || constant < 0) throw new JobRadarError("INVALID_CONFIG", `The fusion constant must be a number of 0 or more, not ${constant}`);
  return constant;
}

/** What fusion made of one posting. */
export interface FusedPosition {
  /** The sum over the rankings that hold the posting of 1 / (constant + rank); 0 for a posting that no ranking holds. */
  score: number;
  /** 1 for the best fused score. */
  rank: number;
}

/**
 * Reciprocal Rank Fusion. `ranks[i]` holds the rank (1 is best) of posting `i` in each ranking, `undefined` where the
 * ranking does not hold the posting; every posting has one entry per ranking. A posting scores
 *   sum over the rankings that hold it of 1 / (constant + rank),
 * so a posting missing from a ranking gets nothing from it and is not punished beyond that. Postings are ordered by
 * score; equal scores go to the posting with the better single rank, then to the one that comes first in `ranks`.
 * The result is in the order of `ranks`. Pure: it knows no posting, only ranks.
 */
export function fuseRanks(ranks: readonly (readonly (number | undefined)[])[], constant: number): FusedPosition[] {
  checkFusionConstant(constant);
  const scored = ranks.map((own) => {
    let score = 0;
    let best = Infinity;
    for (const rank of own) {
      if (rank === undefined) continue;
      if (!Number.isInteger(rank) || rank < 1) throw new JobRadarError("INVALID_CONFIG", `A rank must be a whole number of 1 or more, not ${rank}`);
      score += 1 / (constant + rank);
      best = Math.min(best, rank);
    }
    return { score, best };
  });
  const order = scored.map((_, index) => index).sort((a, z) => {
    const first = scored[a] as (typeof scored)[number];
    const second = scored[z] as (typeof scored)[number];
    return second.score - first.score || first.best - second.best || a - z;
  });
  const positions = new Array<FusedPosition>(ranks.length);
  order.forEach((index, place) => {
    positions[index] = { score: (scored[index] as (typeof scored)[number]).score, rank: place + 1 };
  });
  return positions;
}
