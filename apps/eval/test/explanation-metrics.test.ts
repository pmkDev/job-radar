import { describe, expect, it } from "vitest";
import { schemaValidityRate, scoreSpread, unsupportedStatementRate } from "../src/explanation-metrics.js";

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
