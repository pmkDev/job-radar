import { JobRadarError } from "./errors.js";

/**
 * BM25 (Okapi) over tokenised documents. Pure: it knows no language and no posting, only tokens.
 *
 * For a query term t and a document d of length |d| (in tokens):
 *   idf(t)   = ln(1 + (N - n(t) + 0.5) / (n(t) + 0.5))        N documents, n(t) of them hold t
 *   score    = sum over the query's terms of  q(t) * idf(t) * f(t,d) * (k1 + 1) / (f(t,d) + k1 * (1 - b + b * |d| / avgdl))
 * `q(t)` is how often the term occurs in the query, so a term that the query repeats weighs more; `f(t,d)` is its
 * count in the document. The idf is the form that never goes negative.
 */

export interface Bm25Parameters {
  /** Term frequency saturation, 0 or more; 1.2 by default. 0 ignores how often a term occurs, only whether it does. */
  k1?: number;
  /** Length normalisation, 0 to 1; 0.75 by default. 0 ignores the document length, 1 scales fully by it. */
  b?: number;
}

export const DEFAULT_BM25_K1 = 1.2;
export const DEFAULT_BM25_B = 0.75;

/** Checks both parameters and returns them with their defaults. */
export function bm25ParametersOf({ k1 = DEFAULT_BM25_K1, b = DEFAULT_BM25_B }: Bm25Parameters = {}): { k1: number; b: number } {
  if (!Number.isFinite(k1) || k1 < 0) throw new JobRadarError("INVALID_CONFIG", `BM25 k1 must be a number of 0 or more, not ${k1}`);
  if (!Number.isFinite(b) || b < 0 || b > 1) throw new JobRadarError("INVALID_CONFIG", `BM25 b must be a number from 0 to 1, not ${b}`);
  return { k1, b };
}

/** The BM25 score of every document for the query, in the order of `documents`. An empty query or corpus scores 0. */
export function bm25Scores(documents: readonly (readonly string[])[], query: readonly string[], parameters: Bm25Parameters = {}): number[] {
  const { k1, b } = bm25ParametersOf(parameters);
  const count = documents.length;
  const totalLength = documents.reduce((sum, tokens) => sum + tokens.length, 0);
  const averageLength = count === 0 ? 0 : totalLength / count;

  const queryCounts = new Map<string, number>();
  for (const term of query) queryCounts.set(term, (queryCounts.get(term) ?? 0) + 1);

  const frequencies = documents.map((tokens) => {
    const counts = new Map<string, number>();
    for (const token of tokens) if (queryCounts.has(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
    return counts;
  });
  const documentFrequency = new Map<string, number>();
  for (const counts of frequencies) for (const term of counts.keys()) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);

  return documents.map((tokens, index) => {
    const counts = frequencies[index];
    const lengthRatio = averageLength === 0 ? 0 : tokens.length / averageLength;
    let score = 0;
    for (const [term, weight] of queryCounts) {
      const frequency = counts?.get(term) ?? 0;
      if (frequency === 0) continue;
      const holders = documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (count - holders + 0.5) / (holders + 0.5));
      score += (weight * idf * frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * lengthRatio));
    }
    return score;
  });
}
