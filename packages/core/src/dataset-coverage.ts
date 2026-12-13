import type { ShortlistEntry } from "./shortlist.js";

/** How many postings at the top of a ranking the coverage figure looks at. */
export const COVERAGE_TOP = 20;

/** How many postings the list of the largest rank disagreements holds. */
export const DISAGREEMENT_LIMIT = 5;

/** How a user marked a posting, as far as the dataset hints care. */
export type MarkedAs = "interesting" | "applied" | "hidden";

/** A posting the user marked, whether it is on the shortlist or not. */
export interface MarkedPosting {
  postingId: string;
  kind: MarkedAs;
}

/** Why a posting is suggested for a rating. */
export type SuggestionReason =
  | { kind: "marked"; mark: MarkedAs }
  | { kind: "top"; rank: number }
  | { kind: "disagreement"; lexicalRank: number; denseRank: number; difference: number };

/** A posting that would add to the dataset when rated, with every reason that qualifies it. */
export interface Suggestion {
  postingId: string;
  reasons: SuggestionReason[];
}

/** How many of the top postings of a ranking are rated: `rated` of `of`. */
export interface Coverage {
  rated: number;
  of: number;
}

/**
 * How many of the first `of` postings of `ranking` (ids, best first) are in `rated`. `of` is `COVERAGE_TOP` unless the
 * caller has fewer postings to look at. A posting listed twice counts once.
 */
export function coverageOfTop(ranking: readonly string[], rated: ReadonlySet<string>, of: number = COVERAGE_TOP): Coverage {
  const top = new Set(ranking.slice(0, of));
  return { rated: [...top].filter((id) => rated.has(id)).length, of };
}

/** The marked postings that are not rated, in the order of `marked`. */
export function markedUnrated(marked: readonly MarkedPosting[], rated: ReadonlySet<string>): Suggestion[] {
  return marked.filter(({ postingId }) => !rated.has(postingId)).map(({ postingId, kind }) => ({ postingId, reasons: [{ kind: "marked", mark: kind }] }));
}

/** The unrated postings among the first `COVERAGE_TOP` of `ordered` (best first), each with its place. */
export function topUnrated(ordered: readonly Pick<ShortlistEntry, "postingId">[], rated: ReadonlySet<string>): Suggestion[] {
  return ordered.slice(0, COVERAGE_TOP).flatMap(({ postingId }, index) => (rated.has(postingId) ? [] : [{ postingId, reasons: [{ kind: "top" as const, rank: index + 1 }] }]));
}

/**
 * The unrated postings that the BM25 and the dense ranking place most differently, largest rank difference first (equal
 * differences keep the order of `entries`). A posting that one of the two did not rank, or whose two ranks are equal, is not
 * listed. At most `limit` postings.
 */
export function rankDisagreements(entries: readonly Pick<ShortlistEntry, "postingId" | "lexicalRank" | "denseRank">[], rated: ReadonlySet<string>, limit: number = DISAGREEMENT_LIMIT): Suggestion[] {
  return entries
    .flatMap(({ postingId, lexicalRank, denseRank }, position) => {
      if (rated.has(postingId) || lexicalRank === undefined || denseRank === undefined) return [];
      const difference = Math.abs(lexicalRank - denseRank);
      return difference === 0 ? [] : [{ postingId, lexicalRank, denseRank, difference, position }];
    })
    .sort((a, z) => z.difference - a.difference || a.position - z.position)
    .slice(0, limit)
    .map(({ postingId, lexicalRank, denseRank, difference }) => ({ postingId, reasons: [{ kind: "disagreement", lexicalRank, denseRank, difference }] }));
}

/** The lists with every posting once: its place is that of its first list, its reasons are those of all lists. */
export function mergeSuggestions(...lists: readonly (readonly Suggestion[])[]): Suggestion[] {
  const merged = new Map<string, Suggestion>();
  for (const { postingId, reasons } of lists.flat()) {
    const known = merged.get(postingId);
    if (known) known.reasons.push(...reasons);
    else merged.set(postingId, { postingId, reasons: [...reasons] });
  }
  return [...merged.values()];
}

/** What the dataset lacks for one variant: the three suggestion lists, the postings with all their reasons, and the coverage figure. */
export interface DatasetHints {
  marked: Suggestion[];
  top: Suggestion[];
  disagreement: Suggestion[];
  /** Every suggested posting once, with every reason; marked first, then top, then disagreement. */
  suggestions: Suggestion[];
  coverage: Coverage;
}

export interface DatasetHintsInput {
  /** The shortlist entries in the order the list shows them (by total score, best first). */
  ordered: readonly ShortlistEntry[];
  /** The ids of the postings rated for the variant. */
  rated: ReadonlySet<string>;
  /** Every posting the user marked. */
  marked: readonly MarkedPosting[];
}

/** The dataset hints of one variant. Pure: it reads nothing and changes nothing. */
export function datasetHints({ ordered, rated, marked }: DatasetHintsInput): DatasetHints {
  const markedList = markedUnrated(marked, rated);
  const top = topUnrated(ordered, rated);
  const disagreement = rankDisagreements(ordered, rated);
  return {
    marked: markedList,
    top,
    disagreement,
    suggestions: mergeSuggestions(markedList, top, disagreement),
    coverage: coverageOfTop(
      ordered.map(({ postingId }) => postingId),
      rated,
      Math.min(COVERAGE_TOP, ordered.length),
    ),
  };
}
