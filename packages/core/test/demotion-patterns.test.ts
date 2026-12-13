import { describe, expect, it } from "vitest";
import { DEMOTION_WEIGHT_MAX, findPatternMatches, matchPatterns, MAX_MATCH_TEXT, parseDemotionPatterns, patternProblem, type DemotionPattern } from "@job-radar/core";

const entry = (change: Record<string, unknown> = {}) => ({ id: "people-management", label: "People management", patterns: ["people management", "disciplinary responsibility"], weight: 10, enabled: true, ...change });

describe("checking one pattern", () => {
  it.each([
    ["people management", undefined],
    ["\\bhead of [a-z]+", undefined],
    ["fuhrungserfahrung", undefined],
    ["", "empty"],
    ["   ", "empty"],
    ["ab", "too-short"],
    ["a".repeat(201), "too-long"],
    ["(unclosed", "invalid"],
    ["*people", "invalid"],
    [".*", "too-broad"],
    ["(?:team)?", "too-broad"],
    ["\\w\\w\\w", "too-broad"],
    [".{3,}", "too-broad"],
    ["the", "too-broad"],
    ["THE", "too-broad"],
    ["(a+)+$", "nested-quantifier"],
    ["(\\w+\\s?)*end", "nested-quantifier"],
    ["(?:x*)*y", "nested-quantifier"],
    ["((ab+)c)+d", "nested-quantifier"],
    ["(a{2,})+b", "nested-quantifier"],
    ["(manage|management)+ role", "nested-quantifier"],
    ["(?:lead|senior) management", undefined],
    ["(\\d+ years)? of leadership", undefined],
    ["[(a+)+]x+ team", undefined],
    ["\\(a+\\)+ team", undefined],
    ["(a+){2,5}b", undefined],
  ])("judges %j as %j", (pattern, code) => {
    expect(patternProblem(pattern)?.code).toBe(code);
  });

  it("names what is wrong with a pattern that is no regular expression", () => {
    expect(patternProblem("(unclosed")?.detail).not.toBe("");
  });
});

describe("parsing demotion patterns", () => {
  it("reads a list and trims text", () => {
    expect(parseDemotionPatterns([entry({ label: "  People management ", patterns: [" people management "], enabled: false })])).toEqual([
      { id: "people-management", label: "People management", patterns: ["people management"], weight: 10, enabled: false },
    ]);
  });

  it("reads an empty list", () => {
    expect(parseDemotionPatterns([])).toEqual([]);
  });

  it.each([
    ["not a list", { entry: 1 }, /expected a list/],
    ["an entry that is no object", [3], /entry 1 is not an object/],
    ["an unknown field", [entry({ note: "x" })], /unknown field "note"/],
    ["a bad id", [entry({ id: "People Management" })], /needs an id/],
    ["a missing label", [entry({ label: " " })], /needs a label/],
    ["no patterns", [entry({ patterns: [] })], /non-empty list/],
    ["a pattern that is no string", [entry({ patterns: [4] })], /non-empty list/],
    ["an empty pattern", [entry({ patterns: ["  "] })], /is empty/],
    ["a pattern that is no expression", [entry({ patterns: ["(oops"] })], /not a regular expression/],
    ["a pattern that is too broad", [entry({ patterns: [".*"] })], /too broad/],
    ["a weight of zero", [entry({ weight: 0 })], /weight must be a whole number from 1 to 30/],
    ["a weight above the maximum", [entry({ weight: DEMOTION_WEIGHT_MAX + 1 })], /weight must be/],
    ["a fractional weight", [entry({ weight: 2.5 })], /weight must be/],
    ["a switch that is no boolean", [entry({ enabled: "yes" })], /enabled must be/],
    ["an id used twice", [entry(), entry()], /used twice/],
  ])("refuses %s", (_name, input, message) => {
    expect(() => parseDemotionPatterns(input)).toThrow(message);
    try {
      parseDemotionPatterns(input);
    } catch (error) {
      expect(error).toMatchObject({ code: "INVALID_CONFIG" });
    }
  });

  it("accepts what it returns", () => {
    const list: DemotionPattern[] = parseDemotionPatterns([entry()]);
    expect(parseDemotionPatterns(JSON.parse(JSON.stringify(list)))).toEqual(list);
  });
});

describe("finding matches", () => {
  const text = "We need 5 years of People Management and disciplinary responsibility for the team.";

  it("returns the stretches of the original text, ignoring case", () => {
    const ranges = findPatternMatches(text, ["people management", "disciplinary responsibility"]);
    expect(ranges.map(({ start, end }) => text.slice(start, end))).toEqual(["People Management", "disciplinary responsibility"]);
  });

  it("matches without regard to accents and maps back to the original characters", () => {
    const german = "Gesucht: Führungserfahrung im Team, Straße frei.";
    const ranges = findPatternMatches(german, ["fuhrungserfahrung", "strasse"]);
    expect(ranges.map(({ start, end }) => german.slice(start, end))).toEqual(["Führungserfahrung", "Straße"]);
  });

  it("ignores the case of the pattern as well", () => {
    expect(findPatternMatches("Head of Engineering", ["HEAD OF [a-z]+"])).toEqual([{ start: 0, end: 19 }]);
  });

  it("joins overlapping stretches", () => {
    const ranges = findPatternMatches("people management skills", ["people management", "management skills"]);
    expect(ranges).toEqual([{ start: 0, end: 24 }]);
  });

  it("finds every occurrence", () => {
    expect(findPatternMatches("founder mindset, founder mentality", ["founder"])).toEqual([
      { start: 0, end: 7 },
      { start: 17, end: 24 },
    ]);
  });

  it("finds nothing for text without a match, an empty list or an unusable pattern", () => {
    expect(findPatternMatches(text, ["head of sales"])).toEqual([]);
    expect(findPatternMatches(text, [])).toEqual([]);
    expect(findPatternMatches(text, ["(oops"])).toEqual([]);
    expect(findPatternMatches("", ["people"])).toEqual([]);
  });
});

describe("bounded matching", () => {
  const hostile = `${"a".repeat(40)}!`;

  it("refuses catastrophic patterns at once", () => {
    const started = Date.now();
    for (const pattern of ["(a+)+$", "(a*)*b", "(a|aa)+$"]) {
      expect(patternProblem(pattern)?.code).toBe("nested-quantifier");
    }
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("skips a catastrophic pattern, reports it and still applies the others", () => {
    const text = `${hostile} needs people management`;
    const started = Date.now();
    const { ranges, skipped, truncated } = matchPatterns(text, ["(a+)+$", "people management"]);
    expect(Date.now() - started).toBeLessThan(500);
    expect(skipped).toEqual(["(a+)+$"]);
    expect(truncated).toBe(false);
    expect(ranges.map(({ start, end }) => text.slice(start, end))).toEqual(["people management"]);
    expect(findPatternMatches(text, ["(a+)+$", "people management"])).toEqual(ranges);
  });

  it("searches only the start of a very long text and says so", () => {
    const text = `people management ${"x".repeat(MAX_MATCH_TEXT)} people management`;
    const { ranges, truncated, skipped } = matchPatterns(text, ["people management"]);
    expect(truncated).toBe(true);
    expect(skipped).toEqual([]);
    expect(ranges).toEqual([{ start: 0, end: 17 }]);
  });

  it("reports nothing skipped for ordinary patterns", () => {
    expect(matchPatterns("Head of Engineering", ["head of [a-z]+"])).toEqual({ ranges: [{ start: 0, end: 19 }], skipped: [], truncated: false });
  });

  it("rejects a catastrophic pattern from stored data", () => {
    expect(() => parseDemotionPatterns([entry({ patterns: ["(a+)+$"] })])).toThrow(/repeats a group/);
  });
});
