import { JobRadarError } from "@job-radar/core";
import type { Baseline, Comparison, MetricComparison } from "./baseline.js";
import type { DriftRun } from "./drift-run.js";

/** The first line of the issue body: how a later run finds the open drift issue again and updates it instead of opening another. */
export const DRIFT_ISSUE_MARKER = "<!-- job-radar-eval-drift -->";

export const DRIFT_ISSUE_TITLE = "Eval drift: metrics moved beyond the baseline tolerance";

export interface DriftIssue {
  title: string;
  body: string;
}

export interface DriftContext {
  /** The link to the workflow run that measured the deviation. */
  runUrl: string;
}

/** Shapes of keys and tokens that must never reach an issue; the text is refused when one is found. */
const SECRET_SHAPES = [/\bsk-[A-Za-z0-9_-]{8,}/, /\bAIza[0-9A-Za-z_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{16,}/, /\bgithub_pat_[A-Za-z0-9_]{16,}/, /\bBearer\s+\S{12,}/i, /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+/i, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

function assertNoSecretShape(text: string): void {
  if (SECRET_SHAPES.some((shape) => shape.test(text))) throw new JobRadarError("INVALID_OPTION", "The drift issue text holds something shaped like a key or token and is not published");
}

const fixed = (value: number | undefined): string => (value === undefined ? "missing" : value.toFixed(4));

function rowOf(item: MetricComparison): string {
  const delta = item.delta === undefined ? "n/a" : `${item.delta >= 0 ? "+" : ""}${item.delta.toFixed(4)}`;
  const status = item.status === "worse" ? "worse" : item.status === "missing-in-run" ? "missing in the run" : "missing in the baseline";
  return `| ${item.entry} | ${item.metric} | ${fixed(item.baseline)} | ${fixed(item.run)} | ${delta} | ${item.tolerance} | ${status} |`;
}

/** The models of a run as one line each: the stage, the provider and the pinned id. */
function modelLines(record: DriftRun): string[] {
  const lines = record.stageModels.map((entry) => `- ${entry.stage}: ${entry.provider} / ${entry.model} (${entry.kind}${entry.transport === "claude-code" ? ", through Claude Code" : ""})`);
  if (record.promptVersion !== null) lines.push(`- reranking prompt version: ${record.promptVersion}`);
  return lines.length === 0 ? ["- no AI model in this stage"] : lines;
}

/**
 * The issue for a comparison with deviations: the deviating metrics with baseline, run, change and tolerance, the run link
 * and the model versions of the run and of the baseline. Pure; built from numbers, model ids and the link only.
 * Returns undefined when nothing deviates or the run is not comparable (that is no drift).
 */
export function buildDriftIssue(comparison: Comparison, record: DriftRun, baseline: Baseline, context: DriftContext): DriftIssue | undefined {
  if (!comparison.comparable || comparison.deviations.length === 0) return undefined;
  if (!/^https:\/\/[^\s<>]+$/.test(context.runUrl)) throw new JobRadarError("INVALID_OPTION", "The run link must be an https URL");
  const body = [
    DRIFT_ISSUE_MARKER,
    `The weekly \`evals\` run of ${record.date} (stage ${record.stage}) measured ${comparison.deviations.length} metric${comparison.deviations.length === 1 ? "" : "s"} beyond the tolerance against the baseline of ${baseline.date}.`,
    "",
    `Run: ${context.runUrl}`,
    "",
    "| Entry | Metric | Baseline | Run | Change | Tolerance | Status |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...comparison.deviations.map(rowOf),
    "",
    "Models of this run:",
    ...modelLines(record),
    record.embeddingModel === null ? "- no embedding model in this stage" : `- embedding model: ${record.embeddingModel}`,
    "",
    "Models of the baseline:",
    ...(baseline.models.length === 0 ? ["- none"] : baseline.models.map((model) => `- ${model}`)),
    baseline.embeddingModel === null ? "- no embedding model" : `- embedding model: ${baseline.embeddingModel}`,
    "",
    "If the change is wanted (a deliberate model or prompt change), write a new baseline in a pull request (`--update-baseline`). Otherwise find what moved: a provider updating a model, a changed prompt or a changed dataset. A later run with the same deviation updates this issue.",
    "",
    "---",
    "Opened by the `evals` workflow with the repository token.",
  ].join("\n");
  const issue = { title: DRIFT_ISSUE_TITLE, body };
  assertNoSecretShape(`${issue.title}\n${issue.body}`);
  return issue;
}
