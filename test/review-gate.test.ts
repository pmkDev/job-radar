import { describe, expect, it } from "vitest";
import { COMMENT_MARKER, evaluateReview } from "../scripts/review/gate.js";

const approve = {
  verdict: "APPROVE",
  scope: "Adds the review gate; checked against #2 and CODING_STANDARDS.md",
  specSource: "#2 (parent #1)",
  standards: [],
  spec: [],
};

describe("review gate", () => {
  it("fails when the reviewer produced no verdict", () => {
    const result = evaluateReview("", { workflowChanged: false });
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/no verdict/);
  });

  it("passes an APPROVE verdict without hard findings", () => {
    const result = evaluateReview(JSON.stringify(approve), { workflowChanged: false });
    expect(result.passed).toBe(true);
    expect(result.warning).toBe(false);
    expect(result.message).toBe("review gate: APPROVE, 0 hard, 0 judgement");
  });

  it("fails a REWORK verdict", () => {
    const rework = {
      ...approve,
      verdict: "REWORK",
      spec: [{ severity: "hard", title: "Missing timeout handling", location: "", detail: "" }],
    };
    const result = evaluateReview(JSON.stringify(rework), { workflowChanged: false });
    expect(result.passed).toBe(false);
    expect(result.message).toBe("review gate: REWORK, 1 hard, 0 judgement");
  });

  it("fails an APPROVE verdict that still lists a hard finding", () => {
    const inconsistent = {
      ...approve,
      standards: [{ severity: "hard", title: "Uses any", location: "src/x.ts:3", detail: "" }],
    };
    const result = evaluateReview(JSON.stringify(inconsistent), { workflowChanged: false });
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/APPROVE but 1 hard finding/);
  });

  it.each([
    ["not JSON", "{verdict: APPROVE"],
    ["an unknown verdict", JSON.stringify({ ...approve, verdict: "LGTM" })],
    ["findings that are not a list", JSON.stringify({ ...approve, spec: "none" })],
    ["a finding without severity", JSON.stringify({ ...approve, spec: [{ title: "x" }] })],
    ["a JSON array", "[]"],
  ])("fails closed on %s", (_label, raw) => {
    const result = evaluateReview(raw, { workflowChanged: false });
    expect(result.passed).toBe(false);
    expect(result.message).toMatch(/^review gate: unreadable verdict/);
  });

  it("passes with a warning when the PR changes the review workflow and no verdict exists", () => {
    const result = evaluateReview("", { workflowChanged: true });
    expect(result.passed).toBe(true);
    expect(result.warning).toBe(true);
    expect(result.message).toMatch(/changes the review setup.*review this PR by hand/);
  });

  it("still judges a verdict when the PR changes the review workflow", () => {
    const rework = { ...approve, verdict: "REWORK" };
    const result = evaluateReview(JSON.stringify(rework), { workflowChanged: true });
    expect(result.passed).toBe(false);
  });

  it("renders a PR comment with the standards and spec axes reported separately", () => {
    const review = {
      ...approve,
      standards: [
        {
          severity: "judgement",
          title: "Possible Primitive Obsession",
          location: "src/core/posting.ts:12",
          detail: "Compensation is a bare string.",
        },
      ],
      spec: [],
    };
    const { comment } = evaluateReview(JSON.stringify(review), { workflowChanged: false });
    expect(comment.startsWith(COMMENT_MARKER)).toBe(true);
    expect(comment).toContain("**Verdict: APPROVE**");
    expect(comment).toContain("Checked against #2 (parent #1)");
    const standards = comment.indexOf("## Standards");
    const spec = comment.indexOf("## Spec");
    expect(standards).toBeGreaterThan(-1);
    expect(spec).toBeGreaterThan(standards);
    const standardsSection = comment.slice(standards, spec);
    expect(standardsSection).toContain(
      "- judgement: Possible Primitive Obsession (`src/core/posting.ts:12`): Compensation is a bare string.",
    );
    expect(comment.slice(spec)).toContain("No findings.");
  });

  it("renders a comment that says the review did not finish when there is no verdict", () => {
    const { comment } = evaluateReview("", { workflowChanged: false });
    expect(comment.startsWith(COMMENT_MARKER)).toBe(true);
    expect(comment).toContain("review gate: no verdict");
  });

  describe("reusable verdict", () => {
    it.each([
      ["APPROVE", approve],
      ["REWORK", { ...approve, verdict: "REWORK" }],
    ])("records a clean %s, so a later merge-only push may reuse it", (verdict, review) => {
      const result = evaluateReview(JSON.stringify(review), { workflowChanged: false });
      expect(result.verdict).toBe(verdict);
    });

    it.each([
      ["no verdict", ""],
      ["an unreadable verdict", "{verdict: APPROVE"],
      [
        "an APPROVE with a hard finding",
        JSON.stringify({
          ...approve,
          spec: [{ severity: "hard", title: "x", location: "", detail: "" }],
        }),
      ],
    ])("records nothing for %s", (_label, raw) => {
      expect(evaluateReview(raw, { workflowChanged: false }).verdict).toBeUndefined();
      expect(evaluateReview(raw, { workflowChanged: true }).verdict).toBeUndefined();
    });
  });
});
