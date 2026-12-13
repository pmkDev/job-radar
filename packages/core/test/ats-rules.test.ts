import { describe, expect, it } from "vitest";
import { atsKeywordCoverage, checkAtsLayout, CV_HEADINGS, type StructuredCv } from "@job-radar/core";

/** Invented data only. */
const cv = (changes: Partial<StructuredCv> = {}): StructuredCv => ({
  schemaVersion: 1,
  promptVersion: "cv-generation@test",
  model: "test-model",
  language: "en",
  headings: { ...CV_HEADINGS.en },
  contact: [{ kind: "name", value: "Alex Example" }],
  sections: [
    { kind: "summary", lines: [{ text: "Engineering lead with six years of TypeScript.", factIds: ["f1"] }] },
    { kind: "experience", lines: [{ text: "Led a team of eight engineers at Marblefield Example AG", factIds: ["f2"] }, { text: "Hired four engineers", factIds: ["f2"] }] },
    { kind: "skills", lines: [{ text: "TypeScript, K8s", factIds: ["f3"] }] },
    { kind: "education", lines: [] },
  ],
  ...changes,
});

const extracted = ["Alex Example", "Summary", "Engineering lead with six years of TypeScript.", "Experience", "• Led a team of eight engineers at Marblefield", "Example AG", "• Hired four engineers", "Skills", "• TypeScript, K8s"].join("\n");
const result = (report: ReturnType<typeof checkAtsLayout>, rule: string) => report.rules.find((entry) => entry.rule === rule)!;

describe("checkAtsLayout", () => {
  it("passes every rule with a reason for a clean CV and its extracted text", () => {
    const report = checkAtsLayout(cv(), extracted);
    expect(report.passed).toBe(true);
    expect(report.rules.map(({ rule }) => rule)).toEqual(["single-column", "standard-headings", "extractable-text", "reading-order"]);
    expect(report.rules.every(({ passed, reason }) => passed && reason !== "")).toBe(true);
  });

  it("reports a non-standard heading", () => {
    const report = checkAtsLayout(cv({ headings: { ...CV_HEADINGS.en, experience: "My Journey" } }), extracted);
    expect(report.passed).toBe(false);
    expect(result(report, "standard-headings")).toMatchObject({ passed: false, reason: expect.stringContaining("My Journey") });
  });

  it("accepts the German standard headings of a German CV and rejects English ones in it", () => {
    expect(result(checkAtsLayout(cv({ language: "de", headings: { ...CV_HEADINGS.de } }), extracted), "standard-headings").passed).toBe(true);
    expect(result(checkAtsLayout(cv({ language: "de" }), extracted), "standard-headings").passed).toBe(false);
  });

  it("ignores the heading of an empty section", () => {
    expect(result(checkAtsLayout(cv({ headings: { ...CV_HEADINGS.en, education: "Schools" } }), extracted), "standard-headings").passed).toBe(true);
  });

  it.each([["empty", ""], ["blank", "  \n \t "], ["too short", "Alex"], ["replacement characters", "��� Summary ��� Experience ��"], ["symbols", "@#$%^&*()_+{}|:<>?~`-=[]\;',./!@#$%^&*()"]])("fails the extractability rule for %s text", (_name, text) => {
    expect(result(checkAtsLayout(cv(), text), "extractable-text").passed).toBe(false);
  });

  it("fails the single-column rule for a column gap in the extracted text, naming the line", () => {
    const columns = extracted.replace("Summary", "Summary      Skills");
    expect(result(checkAtsLayout(cv(), columns), "single-column")).toMatchObject({ passed: false, reason: expect.stringContaining("Line 2") });
    expect(result(checkAtsLayout(cv(), extracted.replace("Summary", "Summary\tSkills")), "single-column").passed).toBe(false);
  });

  it("fails the single-column rule for a tab inside a CV line", () => {
    const tabbed = cv({ sections: [{ kind: "skills", lines: [{ text: "TypeScript\tK8s", factIds: ["f3"] }] }] });
    expect(result(checkAtsLayout(tabbed, "Skills\nTypeScript K8s and more words here"), "single-column").passed).toBe(false);
  });

  it("fails the reading-order rule when sections come out in another order", () => {
    const swapped = ["Skills", "• TypeScript, K8s", "Summary", "Engineering lead with six years of TypeScript.", "Experience", "• Led a team of eight engineers at Marblefield Example AG", "• Hired four engineers"].join("\n");
    expect(result(checkAtsLayout(cv(), swapped), "reading-order").passed).toBe(false);
  });

  it("fails the reading-order rule for a missing line, naming its place, and ignores case and wrapping", () => {
    const missing = extracted.replace("• Hired four engineers\n", "");
    expect(result(checkAtsLayout(cv(), missing), "reading-order")).toMatchObject({ passed: false, reason: expect.stringContaining("Line 2") });
    expect(result(checkAtsLayout(cv(), extracted.toUpperCase()), "reading-order").passed).toBe(true);
  });
});

describe("atsKeywordCoverage", () => {
  it("is the share of found terms in percent, matching case-insensitively and through the synonym list", () => {
    const coverage = atsKeywordCoverage(cv(), ["typescript", "Kubernetes", "Rust"]);
    expect(coverage).toEqual({ available: true, percent: 66.7, found: ["typescript", "Kubernetes"], missing: ["Rust"] });
  });

  it("is exact for a hand-computed list of four", () => {
    expect(atsKeywordCoverage(cv(), ["TypeScript", "k8s", "Golang", "Rust"])).toMatchObject({ available: true, percent: 50 });
  });

  it("counts repeated terms once and matches whole words only", () => {
    expect(atsKeywordCoverage(cv(), ["Rust", "rust", "Type"])).toMatchObject({ percent: 0, missing: ["Rust", "Type"] });
  });

  it("reports not available, not 100 percent, for an empty or blank list", () => {
    expect(atsKeywordCoverage(cv(), [])).toMatchObject({ available: false });
    expect(atsKeywordCoverage(cv(), ["", "  "])).toMatchObject({ available: false });
  });
});
