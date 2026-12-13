import type { CvEvalResult, CvGroupResult } from "./cv-eval.js";

const share = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

function groupLines(group: CvGroupResult, indent: string): string[] {
  const { lines, atsRules, keywordCoverage } = group;
  return [
    `${indent}Unsupported lines: ${share(lines.unsupportedShare)} (${lines.unsupported} of ${lines.total}; ${lines.supported} supported, ${lines.unchecked} unchecked; the target is 0)`,
    `${indent}ATS rules: ${atsRules.map(({ rule, passed, cvs }) => `${rule} ${passed}/${cvs}`).join(", ")}`,
    `${indent}Keyword coverage of the must-haves: ${keywordCoverage === undefined ? "n/a" : `${keywordCoverage.meanPercent} % mean over ${keywordCoverage.cvs} CVs`}`,
  ];
}

/** The report of a CV run as text: the unsupported-line share, the ATS rule results and the keyword coverage, per variant and overall. */
export function formatCvReport(result: CvEvalResult, thresholdProblems?: readonly string[]): string {
  const lines = [
    `task: cv (fake model ${result.model}, prompt ${result.promptVersion}, answer schema version ${result.answerSchemaVersion})`,
    `${result.requests} requests, ${result.overall.cvs} CVs measured, ${result.controls.cases} control cases`,
    "",
    "All variants",
    ...groupLines(result.overall, "  "),
    ...result.variants.flatMap(({ variantId, result: group }) => [`Variant ${variantId} (${group.cvs} CVs)`, ...groupLines(group, "  ")]),
    `Control cases with a deliberately unsupported line: ${result.controls.caught} of ${result.controls.cases} caught by the evidence check`,
    "The answers are scripted and the model is fake: the numbers guard the evidence check, the ATS rules and the metrics, not the quality of a real model.",
  ];
  if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}
