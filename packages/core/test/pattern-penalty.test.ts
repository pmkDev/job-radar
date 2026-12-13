import { describe, expect, it } from "vitest";
import {
  assessPatterns,
  assessRisk,
  combinedTotal,
  orderShortlistByTotal,
  PATTERN_PENALTY_CAP,
  shortlistCompanyKey,
  RISK_PENALTY_CAP,
  type DemotionPattern,
  type RiskSignal,
  type ShortlistEntry,
} from "@job-radar/core";

/** Invented postings and patterns: nothing here describes a real posting. */
const pattern = (id: string, weight: number, patterns: string[], enabled = true): DemotionPattern => ({ id, label: `Label ${id}`, patterns, weight, enabled });
const people = pattern("people", 10, ["people management"]);
const founder = pattern("founder", 15, ["founder mindset"]);
const head = pattern("head", 20, ["head of"]);

const TEXT = "We expect five years of People Management and a founder mindset. Fakeboard Ltd is invented.";

const entry = (postingId: string, company: string, score: number): ShortlistEntry => ({
  postingId,
  company,
  title: `Role ${postingId}`,
  locations: ["Berlin"],
  url: `https://fakeboard.invalid/${postingId}`,
  score,
  label: "strong",
  source: "reranker",
});

describe("assessPatterns", () => {
  it("takes the weight of a matching pattern off and quotes the matching text", () => {
    const result = assessPatterns(TEXT, [people]);
    expect(result).toMatchObject({ textLoaded: true, active: 1, penalty: 10, capped: false });
    expect(result.matches).toEqual([{ id: "people", label: "Label people", weight: 10, excerpts: ["People Management"] }]);
  });

  it("counts a pattern once however often it matches", () => {
    expect(assessPatterns("people management, people management again", [people]).penalty).toBe(10);
  });

  it("never exceeds the cap with several matches", () => {
    const result = assessPatterns(`${TEXT} Head of nothing in particular.`, [people, founder, head]);
    expect(result.matches.map(({ id }) => id)).toEqual(["people", "founder", "head"]);
    expect(result.penalty).toBe(PATTERN_PENALTY_CAP);
    expect(result.capped).toBe(true);
  });

  it("leaves a posting without a loaded text alone and says so", () => {
    expect(assessPatterns(undefined, [people])).toEqual({ textLoaded: false, active: 1, penalty: 0, capped: false, matches: [] });
  });

  it("ignores switched-off patterns, and no active pattern changes nothing", () => {
    expect(assessPatterns(TEXT, [pattern("off", 10, ["people management"], false)])).toMatchObject({ active: 0, penalty: 0, matches: [] });
    expect(assessPatterns(TEXT, [])).toMatchObject({ active: 0, penalty: 0 });
  });

  it("matches without regard to case and accents and cuts a long match", () => {
    const long = pattern("long", 5, ["start x+ end"]);
    const result = assessPatterns(`Start ${"x".repeat(200)} end`, [long]);
    expect(result.matches[0]!.excerpts[0]!.length).toBeLessThanOrEqual(120);
    expect(result.matches[0]!.excerpts[0]!.endsWith("…")).toBe(true);
    expect(assessPatterns("Personalführung gewünscht", [pattern("accent", 5, ["fuhrung"])]).penalty).toBe(5);
  });
});

describe("combinedTotal", () => {
  it("multiplies fit, risk and pattern penalty: 80 × 0.9 × 0.8 = 57.6", () => {
    expect(combinedTotal(80, 10, 20)).toBe(58);
  });
  it("is the fit without penalties", () => {
    expect(combinedTotal(73, 0, 0)).toBe(73);
  });
  it("at both caps keeps 49 % of the fit: 100 × 0.7 × 0.7", () => {
    expect(combinedTotal(100, RISK_PENALTY_CAP, PATTERN_PENALTY_CAP)).toBe(49);
  });
});

describe("orderShortlistByTotal with patterns", () => {
  const risky: RiskSignal = { id: "growth", finding: "shrinking", source: { kind: "open-positions", open: 2, earlier: 5, daysEarlier: 30 } };
  const entries = [entry("a", "Fakeboard Ltd", 80), entry("b", "Invented Co", 75)];

  it("demotes a matching posting, never removes it", () => {
    const rows = orderShortlistByTotal(entries, new Map(), undefined, { list: [people], texts: new Map([["a", TEXT], ["b", "Nothing to see."]]) });
    expect(rows.map(({ entry: { postingId } }) => postingId)).toEqual(["b", "a"]);
    expect(rows.map(({ fit, patternPenalty, total }) => [fit, patternPenalty, total])).toEqual([[75, 0, 75], [80, 10, 72]]);
    expect(rows[1]!.patternMatches[0]!.excerpts).toEqual(["People Management"]);
  });

  it("combines with an employer risk penalty with worked numbers", () => {
    // Fit 80, growth shrinking costs 10 points (50 to 250 employees assumed), people management costs 10 and founder 15 (25, under the cap).
    const rows = orderShortlistByTotal([entries[0]!], new Map([[shortlistCompanyKey(entries[0]!)!, [risky]]]), undefined, { list: [people, founder], texts: new Map([["a", TEXT]]) });
    const [row] = rows;
    expect(row).toMatchObject({ fit: 80, penalty: 10, patternPenalty: 25, researched: true });
    // 80 × 0.90 × 0.75 = 54
    expect(row!.total).toBe(54);
    expect(row!.total).toBe(Math.round(assessRisk(80, [risky]).total * 0.75));
  });

  it("leaves the scores unchanged without patterns or without a loaded text", () => {
    const base = orderShortlistByTotal(entries, new Map());
    const noPatterns = orderShortlistByTotal(entries, new Map(), undefined, { list: [], texts: new Map([["a", TEXT]]) });
    const noText = orderShortlistByTotal(entries, new Map(), undefined, { list: [people], texts: new Map() });
    expect(noPatterns.map(({ total }) => total)).toEqual(base.map(({ total }) => total));
    expect(noText.map(({ total }) => total)).toEqual(base.map(({ total }) => total));
    expect(noText.every(({ textLoaded }) => !textLoaded)).toBe(true);
    expect(noPatterns.every(({ patternPenalty }) => patternPenalty === 0)).toBe(true);
  });
});
