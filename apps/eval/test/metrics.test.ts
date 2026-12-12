import { describe, expect, it } from "vitest";
import type { Rating } from "@job-radar/core";
import {
  clearlyFittingMissing,
  isClearlyFitting,
  isInteresting,
  meanOf,
  ndcgAtK,
  precisionAtK,
  RATING_MAPPING,
  recallAtK,
  reciprocalRank,
  type Judgments,
} from "../src/metrics.js";

const judged = (ratings: Record<string, Rating>): Judgments => new Map(Object.entries(ratings));

describe("the rating mapping", () => {
  it("counts a rating of 2 as interesting but not as clearly fitting", () => {
    expect(isInteresting(2)).toBe(true);
    expect(isClearlyFitting(2)).toBe(false);
  });

  it("counts 3 as both and 0 and 1 as neither", () => {
    expect([0, 1, 2, 3].map((rating) => [isInteresting(rating as Rating), isClearlyFitting(rating as Rating)])).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [true, true],
    ]);
    expect(RATING_MAPPING).toEqual({ interesting: 2, clearlyFitting: 3 });
  });
});

// Hand-computed: ratings a=3 b=2 c=1 d=0 e=3 f=2; interesting are a, b, e, f (4 of 6).
const ratings = judged({ a: 3, b: 2, c: 1, d: 0, e: 3, f: 2 });

describe("recallAtK", () => {
  it("is the share of the interesting postings in the top K", () => {
    expect(recallAtK(["a", "c", "b", "d", "e", "f"], ratings, 3)).toBe(2 / 4);
    expect(recallAtK(["a", "c", "b", "d", "e", "f"], ratings, 6)).toBe(1);
  });

  it("is 0 for an empty ranking and undefined when nothing is interesting", () => {
    expect(recallAtK([], ratings, 5)).toBe(0);
    expect(recallAtK(["a"], judged({ a: 1, b: 0 }), 5)).toBeUndefined();
  });

  it("holds when the list is shorter than K", () => {
    expect(recallAtK(["a", "b"], ratings, 100)).toBe(2 / 4);
  });

  it("counts a posting that occurs twice once, and one that is not rated as a miss", () => {
    expect(recallAtK(["a", "a", "zzz", "b"], ratings, 2)).toBe(1 / 4);
  });
});

describe("precisionAtK", () => {
  it("is the share of the K places that are interesting", () => {
    expect(precisionAtK(["a", "c", "b", "d", "e", "f"], ratings, 4)).toBe(2 / 4);
    expect(precisionAtK(["e", "f", "a", "b", "c", "d"], ratings, 4)).toBe(1);
  });

  it("divides by K, not by the length, when the list is shorter than K", () => {
    expect(precisionAtK(["a", "b"], ratings, 4)).toBe(2 / 4);
  });

  it("is 0 for an empty ranking", () => {
    expect(precisionAtK([], ratings, 20)).toBe(0);
  });

  it("refuses a K that is not a whole number of 1 or more", () => {
    for (const k of [0, -1, 1.5, Number.NaN]) expect(() => precisionAtK(["a"], ratings, k)).toThrow(/K must be/);
    expect(() => recallAtK(["a"], ratings, 0)).toThrow(/K must be/);
    expect(() => ndcgAtK(["a"], ratings, 0)).toThrow(/K must be/);
  });
});

describe("ndcgAtK", () => {
  const log2 = Math.log2;

  it("is 1 for the best possible order, ties in rating in any order", () => {
    expect(ndcgAtK(["a", "e", "b", "f", "c", "d"], ratings, 4)).toBeCloseTo(1, 12);
    expect(ndcgAtK(["e", "a", "f", "b", "d", "c"], ratings, 4)).toBeCloseTo(1, 12);
  });

  it("discounts by the place: gains 2, 3 at places 1, 2 against the ideal 3, 3", () => {
    // DCG@2 = 2/log2(2) + 3/log2(3); ideal@2 = 3/log2(2) + 3/log2(3)
    const expected = (2 + 3 / log2(3)) / (3 + 3 / log2(3));
    expect(ndcgAtK(["b", "a", "c", "d", "e", "f"], ratings, 2)).toBeCloseTo(expected, 12);
  });

  it("looks at the ideal order of all rated postings, not only the ranked ones", () => {
    // Only "c" (gain 1) is ranked; ideal@2 = 3 + 3/log2(3).
    expect(ndcgAtK(["c"], ratings, 2)).toBeCloseTo(1 / (3 + 3 / log2(3)), 12);
  });

  it("is 0 for an empty ranking and undefined when no posting has a rating above 0", () => {
    expect(ndcgAtK([], ratings, 20)).toBe(0);
    expect(ndcgAtK(["a"], judged({ a: 0, b: 0 }), 20)).toBeUndefined();
  });

  it("holds when the list is shorter than K", () => {
    // Ideal@10 over six postings: 3, 3, 2, 2, 1, 0. DCG of [a]: 3.
    const ideal = 3 + 3 / log2(3) + 2 / 2 + 2 / log2(5) + 1 / log2(6);
    expect(ndcgAtK(["a"], ratings, 10)).toBeCloseTo(3 / ideal, 12);
  });
});

describe("reciprocalRank", () => {
  it("is 1 over the place of the first interesting posting", () => {
    expect(reciprocalRank(["d", "c", "b", "a"], ratings)).toBe(1 / 3);
    expect(reciprocalRank(["a"], ratings)).toBe(1);
  });

  it("is 0 when the ranking holds no interesting posting, also when it is empty", () => {
    expect(reciprocalRank(["c", "d"], ratings)).toBe(0);
    expect(reciprocalRank([], ratings)).toBe(0);
  });

  it("counts a repeated posting once for the places", () => {
    expect(reciprocalRank(["d", "d", "b"], ratings)).toBe(1 / 2);
  });
});

describe("clearlyFittingMissing", () => {
  it("lists the rated-3 postings outside the top K, and a rating of 2 is never listed", () => {
    expect(clearlyFittingMissing(["b", "a", "c", "e"], ratings, 2)).toEqual(["e"]);
    expect(clearlyFittingMissing(["a", "e"], ratings, 100)).toEqual([]);
    expect(clearlyFittingMissing([], ratings, 100)).toEqual(["a", "e"]);
  });
});

describe("meanOf", () => {
  it("averages the defined values and is undefined without any", () => {
    expect(meanOf([1, undefined, 0.5])).toBe(0.75);
    expect(meanOf([undefined])).toBeUndefined();
    expect(meanOf([])).toBeUndefined();
  });
});
