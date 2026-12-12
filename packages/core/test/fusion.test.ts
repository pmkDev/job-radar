import { describe, expect, it } from "vitest";
import { fuseRanks, JobRadarError } from "@job-radar/core";

describe("fuseRanks (Reciprocal Rank Fusion)", () => {
  it("matches a hand-computed example with constant 60", () => {
    // Postings a, b, c in two rankings: BM25 puts a, b, c at 1, 2, 3; dense puts c, a, b at 1, 2, 3.
    //   a: 1/61 + 1/62 = 0.032522, b: 1/62 + 1/63 = 0.032002, c: 1/63 + 1/61 = 0.032266
    const fused = fuseRanks([[1, 2], [2, 3], [3, 1]], 60);
    expect(fused[0]?.score).toBeCloseTo(1 / 61 + 1 / 62, 12);
    expect(fused[1]?.score).toBeCloseTo(1 / 62 + 1 / 63, 12);
    expect(fused[2]?.score).toBeCloseTo(1 / 63 + 1 / 61, 12);
    expect(fused.map(({ rank }) => rank)).toEqual([1, 3, 2]);
  });

  it("uses the constant: the same ranks fuse to different scores", () => {
    // a is first in one ranking and third in the other, b is second in both, c is the reverse of a.
    //   constant 1:   a = 1/2 + 1/4 = 0.75, b = 1/3 + 1/3 = 0.6667, c = 1/4 + 1/2 = 0.75
    //   constant 100: a = 1/101 + 1/103 = 0.019610, b = 2/102 = 0.019608, c = a
    // a and c tie either way (best rank 1 for both), so a comes first because it is given first; b is last.
    const ranks = [[1, 3], [2, 2], [3, 1]];
    const small = fuseRanks(ranks, 1);
    expect(small.map(({ score }) => score)).toEqual([0.75, 2 / 3, 0.75]);
    expect(small.map(({ rank }) => rank)).toEqual([1, 3, 2]);
    const large = fuseRanks(ranks, 100);
    expect(large[0]?.score).toBeCloseTo(1 / 101 + 1 / 103, 12);
    expect(large[1]?.score).toBeCloseTo(2 / 102, 12);
    expect(large.map(({ rank }) => rank)).toEqual([1, 3, 2]);
  });

  it("scores a posting that only one ranking holds with that ranking alone", () => {
    // a: ranks 1 and absent; b: absent and 1; c: 2 and 2. With constant 60: a = b = 1/61 = 0.016393, c = 2/62 = 0.032258.
    const fused = fuseRanks([[1, undefined], [undefined, 1], [2, 2]], 60);
    expect(fused[0]?.score).toBeCloseTo(1 / 61, 12);
    expect(fused[1]?.score).toBeCloseTo(1 / 61, 12);
    expect(fused[2]?.score).toBeCloseTo(2 / 62, 12);
    expect(fused[2]?.rank).toBe(1);
  });

  it("breaks a tie by the better single rank, then by the order given", () => {
    // a (1, 2) and b (2, 1) are tied: 1/61 + 1/62 both ways.
    // Their best rank is 1 for both, so the one given first wins. c (3, 3) is below both.
    expect(fuseRanks([[1, 2], [2, 1], [3, 3]], 60).map(({ rank }) => rank)).toEqual([1, 2, 3]);
    expect(fuseRanks([[2, 1], [1, 2], [3, 3]], 60).map(({ rank }) => rank)).toEqual([1, 2, 3]);
    // With the constant 0, (1, absent) scores 1 and (2, 2) scores 1: the tie goes to the posting whose best rank is 1.
    expect(fuseRanks([[2, 2], [1, undefined]], 0).map(({ rank }) => rank)).toEqual([2, 1]);
  });

  it("puts a posting that no ranking holds last, with a score of 0", () => {
    const fused = fuseRanks([[undefined, undefined], [1, 1]], 60);
    expect(fused).toEqual([{ score: 0, rank: 2 }, { score: 2 / 61, rank: 1 }]);
  });

  it("returns nothing for no postings and refuses a constant that is negative or not finite", () => {
    expect(fuseRanks([], 60)).toEqual([]);
    for (const constant of [-1, Number.NaN, Infinity]) expect(() => fuseRanks([[1]], constant)).toThrow(JobRadarError);
    for (const rank of [0, -1, 1.5, Number.NaN]) expect(() => fuseRanks([[rank]], 60)).toThrow(JobRadarError);
  });
});
