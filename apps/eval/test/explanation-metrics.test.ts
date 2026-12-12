import { describe, expect, it } from "vitest";
import { rankAgreement, schemaValidityRate, scoreSpread, unsupportedStatementRate } from "../src/explanation-metrics.js";

describe("schemaValidityRate", () => {
  it("is the share of requests whose first answer followed the schema: two of four is 0.5", () => {
    expect(schemaValidityRate(["valid", "repaired", "failed", "valid"])).toBe(0.5);
  });

  it("does not count an answer that needed its repair attempt as valid, and counts a failed request", () => {
    expect(schemaValidityRate(["repaired"])).toBe(0);
    expect(schemaValidityRate(["failed", "valid", "valid"])).toBeCloseTo(2 / 3, 10);
  });

  it("is 1 when every answer is valid and undefined without requests", () => {
    expect(schemaValidityRate(["valid", "valid", "valid"])).toBe(1);
    expect(schemaValidityRate([])).toBeUndefined();
  });
});

describe("unsupportedStatementRate", () => {
  it("counts the statements with an invented quote or fact: one of four is 0.25", () => {
    expect(unsupportedStatementRate(["supported", "unsupported", "unchecked", "supported"])).toBe(0.25);
  });

  it("is 0 when no statement is unsupported, also when the list could not decide some", () => {
    expect(unsupportedStatementRate(["supported", "unchecked"])).toBe(0);
  });

  it("is 1 when every statement is unsupported and undefined without statements", () => {
    expect(unsupportedStatementRate(["unsupported", "unsupported"])).toBe(1);
    expect(unsupportedStatementRate([])).toBeUndefined();
  });
});

describe("scoreSpread", () => {
  it("is the highest minus the lowest score per posting, then the mean and the maximum: runs 70/80/75 and 50/50/50 give 10 and 0", () => {
    expect(scoreSpread([[70, 80, 75], [50, 50, 50]])).toEqual({ postings: 2, mean: 5, max: 10 });
  });

  it("measures runs with different scores: 40/90 and 62/60/64 give 50 and 4, so the mean is 27 and the maximum 50", () => {
    expect(scoreSpread([[40, 90], [62, 60, 64]])).toEqual({ postings: 2, mean: 27, max: 50 });
  });

  it("leaves out a posting with a single score, and is undefined when no posting has two", () => {
    expect(scoreSpread([[70, 80, 75], [90]])).toEqual({ postings: 1, mean: 10, max: 10 });
    expect(scoreSpread([[90], []])).toBeUndefined();
    expect(scoreSpread([])).toBeUndefined();
  });
});

describe("rankAgreement", () => {
  it("is 1 when the scores order the postings exactly like the ratings, and -1 when they order them the other way round", () => {
    expect(rankAgreement([{ rating: 0, score: 10 }, { rating: 1, score: 40 }, { rating: 3, score: 90 }])).toEqual({ kind: "value", labels: 3, coefficient: 1 });
    expect(rankAgreement([{ rating: 0, score: 90 }, { rating: 1, score: 40 }, { rating: 3, score: 10 }])).toEqual({ kind: "value", labels: 3, coefficient: -1 });
  });

  it("uses only the order: ratings 1/2/3 with scores 10/11/99 agree perfectly", () => {
    expect(rankAgreement([{ rating: 3, score: 99 }, { rating: 1, score: 10 }, { rating: 2, score: 11 }])).toMatchObject({ coefficient: 1 });
  });

  it("gives tied ratings the mean of their ranks: ratings 3/2/2 against scores 78/71/65 are ranks 3/1.5/1.5 against 3/2/1, so 1.5 / sqrt(3) = 0.866", () => {
    const result = rankAgreement([{ rating: 3, score: 78 }, { rating: 2, score: 71 }, { rating: 2, score: 65 }]);
    expect(result.kind).toBe("value");
    expect(result.kind === "value" ? result.coefficient : undefined).toBeCloseTo(Math.sqrt(3) / 2, 10);
  });

  it("handles ties on both sides and an unsorted input: ratings 3/2/3/0/2 against scores 78/65/85/12.33/71 give 9 / sqrt(90) = 0.9487", () => {
    const result = rankAgreement([{ rating: 3, score: 78 }, { rating: 2, score: 65 }, { rating: 3, score: 85 }, { rating: 0, score: 12.33 }, { rating: 2, score: 71 }]);
    expect(result.kind === "value" ? result.coefficient : undefined).toBeCloseTo(9 / Math.sqrt(90), 10);
  });

  it("is partial and can be zero: ratings 1/3/2 against scores 20/40/10 (ranks 1/3/2 against 2/3/1) give 0.5, and ratings 0/1/2/3 against scores 20/40/10/30 (ranks 1/2/3/4 against 2/4/1/3) give 0", () => {
    const half = rankAgreement([{ rating: 1, score: 20 }, { rating: 3, score: 40 }, { rating: 2, score: 10 }]);
    expect(half.kind === "value" ? half.coefficient : undefined).toBeCloseTo(0.5, 10);
    const none = rankAgreement([{ rating: 0, score: 20 }, { rating: 1, score: 40 }, { rating: 2, score: 10 }, { rating: 3, score: 30 }]);
    expect(none.kind === "value" ? none.coefficient : undefined).toBeCloseTo(0, 10);
  });

  it("gives no number for fewer than three labels, however well they agree", () => {
    expect(rankAgreement([])).toEqual({ kind: "too-few-labels", labels: 0, needed: 3 });
    expect(rankAgreement([{ rating: 0, score: 10 }, { rating: 3, score: 90 }])).toEqual({ kind: "too-few-labels", labels: 2, needed: 3 });
  });

  it("gives no number when all ratings or all scores are equal, because there is no order to compare", () => {
    expect(rankAgreement([{ rating: 2, score: 10 }, { rating: 2, score: 50 }, { rating: 2, score: 90 }])).toEqual({ kind: "no-variation", labels: 3 });
    expect(rankAgreement([{ rating: 0, score: 70 }, { rating: 1, score: 70 }, { rating: 3, score: 70 }])).toEqual({ kind: "no-variation", labels: 3 });
  });
});
