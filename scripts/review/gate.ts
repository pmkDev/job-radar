// Turns the reviewer's structured output into the `review` check result and the PR comment.
// Fails closed: no verdict or an unreadable verdict is not a pass. See REVIEW.md.
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface GateResult {
  passed: boolean;
  /** True when the check passes without a review and the owner must review by hand. */
  warning: boolean;
  message: string;
  comment: string;
  /**
   * The verdict when the gate judged a readable, consistent one; undefined otherwise. Only such
   * a verdict may be reused by a later push that leaves the PR's own change as it is.
   */
  verdict?: "APPROVE" | "REWORK";
}

export const COMMENT_MARKER = "<!-- job-radar-review -->";

type Severity = "hard" | "judgement";

interface Finding {
  severity: Severity;
  title: string;
  location: string;
  detail: string;
}

interface ReviewOutput {
  verdict: "APPROVE" | "REWORK";
  scope: string;
  specSource: string;
  standards: Finding[];
  spec: Finding[];
}

type Parsed = { ok: true; review: ReviewOutput } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseFindings(value: unknown, axis: string): Finding[] | string {
  if (!Array.isArray(value)) return `${axis} is not a list`;
  const findings: Finding[] = [];
  for (const item of value) {
    if (!isRecord(item)) return `${axis} contains a non-object finding`;
    const { severity, title } = item;
    if (severity !== "hard" && severity !== "judgement") {
      return `${axis} finding has severity ${JSON.stringify(severity)}`;
    }
    if (typeof title !== "string") return `${axis} finding has no title`;
    findings.push({
      severity,
      title,
      location: optionalText(item["location"]),
      detail: optionalText(item["detail"]),
    });
  }
  return findings;
}

function parseVerdict(rawOutput: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(rawOutput);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isRecord(data)) return { ok: false, reason: "not a JSON object" };
  const { verdict } = data;
  if (verdict !== "APPROVE" && verdict !== "REWORK") {
    return { ok: false, reason: `unknown verdict ${JSON.stringify(verdict)}` };
  }
  const standards = parseFindings(data["standards"], "standards");
  if (typeof standards === "string") return { ok: false, reason: standards };
  const spec = parseFindings(data["spec"], "spec");
  if (typeof spec === "string") return { ok: false, reason: spec };
  return {
    ok: true,
    review: {
      verdict,
      scope: optionalText(data["scope"]),
      specSource: optionalText(data["specSource"]),
      standards,
      spec,
    },
  };
}

function renderFindings(findings: Finding[]): string {
  if (findings.length === 0) return "No findings.";
  return findings
    .map((f) => {
      const where = f.location ? ` (\`${f.location}\`)` : "";
      const detail = f.detail ? `: ${f.detail}` : "";
      return `- ${f.severity}: ${f.title}${where}${detail}`;
    })
    .join("\n");
}

function renderComment(message: string, review: ReviewOutput | undefined): string {
  const lines = [COMMENT_MARKER, "### Review", "", `\`${message}\``];
  if (review) {
    lines.push("", `**Verdict: ${review.verdict}**`);
    if (review.scope) lines.push("", review.scope);
    lines.push("", `Checked against ${review.specSource || "no spec (none found)"}.`);
    lines.push("", "## Standards", "", renderFindings(review.standards));
    lines.push("", "## Spec", "", renderFindings(review.spec));
  }
  lines.push(
    "",
    "<sub>Two-axis review with the `code-review` skill by Matt Pocock; policy in REVIEW.md.</sub>",
  );
  return lines.join("\n") + "\n";
}

function judge(
  rawOutput: string | undefined,
  workflowChanged: boolean,
): { passed: boolean; warning: boolean; message: string; review?: ReviewOutput } {
  if (!rawOutput) {
    if (workflowChanged) {
      return {
        passed: true,
        warning: true,
        message:
          "review gate: no verdict, but this PR changes the review setup, and the Claude " +
          "GitHub App only runs the review workflow as it is on main; review this PR by hand",
      };
    }
    return {
      passed: false,
      warning: false,
      message: "review gate: no verdict (the review did not finish)",
    };
  }
  const parsed = parseVerdict(rawOutput);
  if (!parsed.ok) {
    return {
      passed: false,
      warning: false,
      message: `review gate: unreadable verdict (${parsed.reason})`,
    };
  }
  const { review } = parsed;
  const findings = [...review.standards, ...review.spec];
  const hard = findings.filter((f) => f.severity === "hard").length;
  const judgement = findings.length - hard;
  if (review.verdict === "APPROVE" && hard > 0) {
    return {
      passed: false,
      warning: false,
      message: `review gate: APPROVE but ${hard} hard finding(s), blocking`,
      review,
    };
  }
  return {
    passed: review.verdict === "APPROVE",
    warning: false,
    message: `review gate: ${review.verdict}, ${hard} hard, ${judgement} judgement`,
    review,
  };
}

export function evaluateReview(
  rawOutput: string | undefined,
  options: { workflowChanged: boolean },
): GateResult {
  const { passed, warning, message, review } = judge(rawOutput, options.workflowChanged);
  const result: GateResult = { passed, warning, message, comment: renderComment(message, review) };
  // An APPROVE that still lists a hard finding is not passed and is not a reusable verdict.
  if (review && (review.verdict === "REWORK" || passed)) result.verdict = review.verdict;
  return result;
}

// CLI used by the review workflow:
//   REVIEW_OUTPUT=<structured output> WORKFLOW_CHANGED=true|false node gate.ts <comment-file>
// Prints the one-line result, writes the PR comment, writes `verdict=<APPROVE|REWORK>` to
// $GITHUB_OUTPUT when the verdict may be reused, exits 1 when the merge must be blocked.
function main(argv: string[]): number {
  const commentFile = argv[2];
  if (!commentFile) {
    console.error("usage: node scripts/review/gate.ts <comment-file>");
    return 2;
  }
  const result = evaluateReview(process.env["REVIEW_OUTPUT"], {
    workflowChanged: process.env["WORKFLOW_CHANGED"] === "true",
  });
  writeFileSync(commentFile, result.comment);
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary) appendFileSync(summary, result.comment);
  const output = process.env["GITHUB_OUTPUT"];
  if (output && result.verdict) appendFileSync(output, `verdict=${result.verdict}\n`);
  console.log(result.warning ? `::warning::${result.message}` : result.message);
  return result.passed ? 0 : 1;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = main(process.argv);
}
