import { describe, expect, it } from "vitest";
import { COVERAGE_TOP, coverageOfTop, datasetHints, markedUnrated, rankDisagreements, topUnrated, type ShortlistEntry } from "../src/index.js";

const entry = (postingId: string, lexicalRank?: number, denseRank?: number): ShortlistEntry => ({
  postingId,
  company: "Placeholder Co",
  title: `Role ${postingId}`,
  locations: [],
  url: "",
  score: 50,
  label: "partial",
  source: "fallback-rule",
  ...(lexicalRank === undefined ? {} : { lexicalRank }),
  ...(denseRank === undefined ? {} : { denseRank }),
});

/** 25 invented postings p01..p25 in list order; p03 is BM25 rank 2 and dense rank 30, p07 is 9 and 1, p12 is 4 and 5. */
const ordered = Array.from({ length: 25 }, (_, index) => {
  const id = `p${String(index + 1).padStart(2, "0")}`;
  if (id === "p03") return entry(id, 2, 30);
  if (id === "p07") return entry(id, 9, 1);
  if (id === "p12") return entry(id, 4, 5);
  if (id === "p22") return entry(id, 1, 40);
  if (id === "p24") return entry(id, 7);
  return entry(id, index + 1, index + 1);
});

describe("the coverage figure", () => {
  it("counts the rated postings among the top 20", () => {
    const ids = ordered.map(({ postingId }) => postingId);
    expect(coverageOfTop(ids, new Set(["p01", "p02", "p20", "p21"]))).toEqual({ rated: 3, of: COVERAGE_TOP });
    expect(coverageOfTop(["p01", "p02", "p03"], new Set(["p01"]), 3)).toEqual({ rated: 1, of: 3 });
    expect(coverageOfTop(ids, new Set())).toEqual({ rated: 0, of: 20 });
  });
});

describe("the suggestion lists", () => {
  const rated = new Set(["p01", "p02"]);

  it("lists the marked postings that are not rated, whether or not they are on the shortlist", () => {
    const marked = [
      { postingId: "p01", kind: "interesting" as const },
      { postingId: "p05", kind: "applied" as const },
      { postingId: "gone-1", kind: "hidden" as const },
    ];
    expect(markedUnrated(marked, rated)).toEqual([
      { postingId: "p05", reasons: [{ kind: "marked", mark: "applied" }] },
      { postingId: "gone-1", reasons: [{ kind: "marked", mark: "hidden" }] },
    ]);
  });

  it("lists the unrated postings of the top 20 with their place", () => {
    const list = topUnrated(ordered, rated);
    expect(list).toHaveLength(18);
    expect(list[0]).toEqual({ postingId: "p03", reasons: [{ kind: "top", rank: 3 }] });
    expect(list.at(-1)).toEqual({ postingId: "p20", reasons: [{ kind: "top", rank: 20 }] });
  });

  it("orders the disagreements by the largest rank difference and skips rated, equal and half-ranked postings", () => {
    expect(rankDisagreements(ordered, new Set(["p22"]))).toEqual([
      { postingId: "p03", reasons: [{ kind: "disagreement", lexicalRank: 2, denseRank: 30, difference: 28 }] },
      { postingId: "p07", reasons: [{ kind: "disagreement", lexicalRank: 9, denseRank: 1, difference: 8 }] },
      { postingId: "p12", reasons: [{ kind: "disagreement", lexicalRank: 4, denseRank: 5, difference: 1 }] },
    ]);
    expect(rankDisagreements(ordered, new Set()).map(({ postingId }) => postingId)).toEqual(["p22", "p03", "p07", "p12"]);
    expect(rankDisagreements(ordered, new Set(), 2).map(({ postingId }) => postingId)).toEqual(["p22", "p03"]);
  });
});

describe("the dataset hints", () => {
  it("shows a posting that qualifies for several reasons once, with all of them", () => {
    const hints = datasetHints({ ordered, rated: new Set(["p01", "p02"]), marked: [{ postingId: "p03", kind: "interesting" }, { postingId: "p30", kind: "hidden" }] });
    expect(hints.suggestions.filter(({ postingId }) => postingId === "p03")).toEqual([
      { postingId: "p03", reasons: [{ kind: "marked", mark: "interesting" }, { kind: "top", rank: 3 }, { kind: "disagreement", lexicalRank: 2, denseRank: 30, difference: 28 }] },
    ]);
    expect(new Set(hints.suggestions.map(({ postingId }) => postingId)).size).toBe(hints.suggestions.length);
    expect(hints.suggestions.map(({ postingId }) => postingId).slice(0, 3)).toEqual(["p03", "p30", "p04"]);
    // p22 is outside the top 20 but its disagreement still qualifies it.
    expect(hints.suggestions.find(({ postingId }) => postingId === "p22")?.reasons).toEqual([{ kind: "disagreement", lexicalRank: 1, denseRank: 40, difference: 39 }]);
    expect(hints.coverage).toEqual({ rated: 2, of: 20 });
  });

  it("shrinks the figure to a short list and has no suggestions once everything is rated", () => {
    const short = ordered.slice(0, 4);
    const hints = datasetHints({ ordered: short, rated: new Set(short.map(({ postingId }) => postingId)), marked: [] });
    expect(hints.coverage).toEqual({ rated: 4, of: 4 });
    expect(hints.suggestions).toEqual([]);
  });
});
