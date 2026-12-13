import { MAIL_CLASSES } from "@job-radar/core";
import { CLAUDE_CODE_CAVEAT } from "./eval-provider.js";
import type { MailEvalResult, NamedValueResult } from "./mail-eval.js";
import { PREDICTED_CLASSES } from "./mail-metrics.js";

const share = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

function namedLine(label: string, value: NamedValueResult): string {
  return `${label}: ${share(value.rate)} (${value.correct} of ${value.total}; named by the mail ${value.named.correct} of ${value.named.total}, rightly left out ${value.unnamed.correct} of ${value.unnamed.total})`;
}

function confusionLines(result: MailEvalResult): string[] {
  const { confusion } = result.classAccuracy;
  const columns = PREDICTED_CLASSES.filter((predicted) => predicted !== "failed" || result.outcomes.failed > 0);
  const width = Math.max("expected \\ answered".length, ...MAIL_CLASSES.map((name) => name.length));
  const cell = (text: string, size: number): string => text.padStart(size);
  const widths = columns.map((column) => Math.max(column.length, 3));
  const header = ["expected \\ answered".padEnd(width), ...columns.map((column, index) => cell(column, widths[index] ?? 3))].join("  ");
  const rows = MAIL_CLASSES.map((expected) => [expected.padEnd(width), ...columns.map((column, index) => cell(String(confusion[expected][column]), widths[index] ?? 3))].join("  "));
  return [header, ...rows].map((line) => `  ${line}`);
}

/**
 * The report of a mail classification run as text: the model, the metrics, the confusion table and the redaction check.
 * A run with the fake classifier says in plain words that it measures no model.
 */
export function formatMailReport(result: MailEvalResult, thresholdProblems?: readonly string[]): string {
  const languages = Object.entries(result.languages).map(([language, count]) => `${count} ${language}`).join(", ");
  const lines = [
    `task: mail-classification (${result.fake ? "fake" : "real"} provider ${result.providerId}, model ${result.model}, prompt ${result.promptVersion})`,
    `transport: ${result.transport}`,
    `${result.mails} invented mails (${languages}); answers: ${result.outcomes.valid} valid, ${result.outcomes.repaired} repaired, ${result.outcomes.failed} failed`,
    "",
    `Class accuracy: ${share(result.classAccuracy.rate)} (${result.classAccuracy.correct} of ${result.classAccuracy.total}; a failed answer counts as wrong)`,
    "Confusion table (rows: expected class, columns: answered class):",
    ...confusionLines(result),
    namedLine("Company accuracy", result.company),
    namedLine("Role accuracy", result.role),
    `Match accuracy: ${share(result.match.rate)} (${result.match.correct} of ${result.match.total}; first proposal is the expected application ${result.match.withApplication.correct} of ${result.match.withApplication.total}, rightly no proposal ${result.match.withoutApplication.correct} of ${result.match.withoutApplication.total})`,
    `Redaction: ${result.redaction.mailsWithLeaks} of ${result.redaction.mails} mails keep an address, a number or a listed string in what is sent (${result.redaction.leaks} findings; the target is 0)${result.redaction.leakedMails.length > 0 ? `: ${result.redaction.leakedMails.join(", ")}` : ""}`,
    result.fake
      ? "The classifier is fake: its answers are scripted from the dataset, with a few scripted errors. These numbers guard the redaction, the schema check, the matching and the metrics; they say nothing about a real model. Measure a model with --provider and --model."
      : "A real model answered. The invented mails are few, so the numbers are a rough guide, not a benchmark; they hold for this model, this prompt version and this dataset only.",
    ...(result.transport === "claude-code" ? [CLAUDE_CODE_CAVEAT] : []),
  ];
  if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}
