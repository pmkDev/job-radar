import type { ExplanationEvalResult } from "./explanation-eval.js";

const share = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

/** The report of an explanation run as text: the three metrics with the prompt, the model and the schema version they were measured with. */
export function formatExplanationReport(result: ExplanationEvalResult, thresholdProblems?: readonly string[]): string {
  const { schemaValidity, statements, scoreSpread } = result;
  const lines = [
    `task: explanation (fake model ${result.model}, prompt ${result.promptVersion}, answer schema version ${result.answerSchemaVersion})`,
    `${result.postings} postings, each explained ${result.runsPerPosting} times: ${result.requests} requests`,
    "",
    `Schema validity: ${share(schemaValidity.rate)} (${schemaValidity.valid} valid, ${schemaValidity.repaired} repaired, ${schemaValidity.failed} failed of ${result.requests} requests; only a first answer that follows the schema counts as valid)`,
    `Unsupported statements: ${share(statements.unsupportedRate)} (${statements.unsupported} of ${statements.total}; ${statements.supported} supported, ${statements.unchecked} unchecked; the target is 0)`,
    scoreSpread === undefined
      ? "Score spread over the runs of a posting: n/a"
      : `Score spread over the ${result.runsPerPosting} runs of a posting (highest minus lowest, 0 to 100): mean ${scoreSpread.mean.toFixed(1)}, max ${scoreSpread.max} over ${scoreSpread.postings} postings`,
    "The answers are scripted and the model is fake: the numbers guard the schema check, the evidence check and the metrics, not the quality of a real model.",
  ];
  if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}
