import { describe, expect, it } from "vitest";
import { bm25Scores, DEFAULT_BM25_B, DEFAULT_BM25_K1, JobRadarError } from "@job-radar/core";

/**
 * A tiny corpus, hand-computed. N = 3 documents of 3, 2 and 1 tokens, average length 2.
 *   d1 = x x y   d2 = y z   d3 = z
 * The idf of x (in 1 of 3 documents) is ln(1 + (3 - 1 + 0.5) / (1 + 0.5)) = ln(8/3); of y (in 2) ln(1 + 1.5 / 2.5) = ln(8/5).
 */
const corpus = [["x", "x", "y"], ["y", "z"], ["z"]];
const idfX = Math.log(8 / 3);
const idfY = Math.log(8 / 5);

describe("bm25Scores", () => {
  it("has the documented defaults", () => {
    expect(DEFAULT_BM25_K1).toBe(1.2);
    expect(DEFAULT_BM25_B).toBe(0.75);
  });

  it("scores by hand with k1 = 1.2 and b = 0 (no length normalisation)", () => {
    // d1: f(x) = 2 -> idf * 2 * 2.2 / (2 + 1.2) = idf * 1.375
    const scores = bm25Scores(corpus, ["x"], { k1: 1.2, b: 0 });
    expect(scores[0]).toBeCloseTo(idfX * 1.375, 10);
    expect(scores[1]).toBe(0);
    expect(scores[2]).toBe(0);
  });

  it("scores by hand with the default b = 0.75", () => {
    // d1 has 3 of 2 average tokens: 2 + 1.2 * (0.25 + 0.75 * 1.5) = 3.65; d2 (y, 2 tokens): 1 + 1.2 * 1 = 2.2; d3 holds no y.
    const scores = bm25Scores(corpus, ["y"]);
    expect(scores[0]).toBeCloseTo((idfY * 1 * 2.2) / (1 + 1.2 * (0.25 + 0.75 * 1.5)), 10);
    expect(scores[1]).toBeCloseTo((idfY * 1 * 2.2) / (1 + 1.2 * 1), 10);
    expect(scores[2]).toBe(0);
    expect(scores[1]!).toBeGreaterThan(scores[0]!);
  });

  it("adds the terms of the query, and a repeated query term weighs twice", () => {
    const both = bm25Scores(corpus, ["x", "y"], { b: 0 });
    const x = bm25Scores(corpus, ["x"], { b: 0 });
    const y = bm25Scores(corpus, ["y"], { b: 0 });
    expect(both[0]).toBeCloseTo(x[0]! + y[0]!, 10);
    expect(bm25Scores(corpus, ["x", "x"], { b: 0 })[0]).toBeCloseTo(2 * x[0]!, 10);
  });

  it("makes k1 = 0 count only whether a term occurs", () => {
    // f * (k1 + 1) / (f + 0) = 1 for any f.
    const scores = bm25Scores(corpus, ["x"], { k1: 0 });
    expect(scores[0]).toBeCloseTo(idfX, 10);
  });

  it("scores a term that is in every document above zero", () => {
    const scores = bm25Scores([["a"], ["a"]], ["a"]);
    // idf = ln(1 + 0.5 / 2.5) = ln(1.2)
    expect(scores[0]).toBeCloseTo(Math.log(1.2) * 2.2 / (1 + 1.2 * (0.25 + 0.75)), 10);
  });

  it("scores 0 for an empty query, an empty corpus and empty documents", () => {
    expect(bm25Scores(corpus, [])).toEqual([0, 0, 0]);
    expect(bm25Scores([], ["x"])).toEqual([]);
    expect(bm25Scores([[], []], ["x"])).toEqual([0, 0]);
  });

  it("rejects parameters out of range", () => {
    for (const parameters of [{ k1: -1 }, { k1: Number.NaN }, { b: -0.1 }, { b: 1.1 }]) {
      expect(() => bm25Scores(corpus, ["x"], parameters)).toThrowError(JobRadarError);
    }
  });
});
