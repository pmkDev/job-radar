import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EXPLANATION_ANSWER_SCHEMA_VERSION, JobRadarError, PROFILE_SCHEMA_VERSION, summarizeAiCalls, type AiCallRecord, type AiTelemetrySink } from "@job-radar/core";
import { jsonlTelemetrySink } from "@job-radar/core/node";
import { loadExplanationDataset } from "./explanation-dataset.js";
import { evaluateExplanations, fakeExplanationModel, type ExplanationModel } from "./explanation-eval.js";
import { buildExplanationRecord } from "./explanation-record.js";
import { formatExplanationReport } from "./explanation-report.js";
import { explanationThresholdFailures, parseExplanationThresholdsText } from "./explanation-thresholds.js";
import { runFileStem, runTelemetryFileName } from "./run-record.js";

/** The invented explanation dataset of the core's tests: the default dataset of the explanation task, measured against the committed thresholds. */
export const GOLDEN_EXPLANATION_DATASET = fileURLToPath(new URL("../../../packages/core/test/fixtures/explanation-dataset/", import.meta.url));

/** The thresholds picked from the first measurement of the explanation task with the fake explainer on the invented explanation dataset. */
export const GOLDEN_EXPLANATION_THRESHOLDS = fileURLToPath(new URL("../thresholds/explanation-golden.json", import.meta.url));

export interface ExplanationTaskOptions {
  /** A dataset folder or cases file; the invented explanation dataset when absent. */
  dataset?: string;
  profile?: string;
  /** Thresholds to check; the committed ones when absent and the dataset is the invented one. */
  thresholds?: string;
  /** Who answers; the fake explainer when absent. */
  explainer?: ExplanationModel;
  writeRecord: boolean;
  recordDirectory: string;
  date: Date;
  evalApp: string;
}

/** Runs the explanation task, prints its report, writes the run record, and returns the exit code (1 when a threshold is missed). */
export async function runExplanationTask(options: ExplanationTaskOptions, stdout: (text: string) => void): Promise<number> {
  const explainer = options.explainer ?? fakeExplanationModel();
  const useGolden = options.dataset === undefined;
  const loaded = loadExplanationDataset(options.dataset ?? GOLDEN_EXPLANATION_DATASET, options.profile);
  const calls: AiCallRecord[] = [];
  const recordDirectory = resolve(options.recordDirectory);
  const stem = runFileStem({ date: options.date.toISOString(), stage: "explanation", search: false });
  const telemetryFile = options.writeRecord ? join(recordDirectory, runTelemetryFileName({ date: options.date.toISOString(), stage: "explanation", search: false })) : undefined;
  if (telemetryFile !== undefined) {
    mkdirSync(recordDirectory, { recursive: true });
    rmSync(telemetryFile, { force: true });
  }
  const fileSink = telemetryFile === undefined ? undefined : jsonlTelemetrySink(telemetryFile);
  const telemetry: AiTelemetrySink = {
    record(call) {
      calls.push(call);
      fileSink?.record(call);
    },
  };
  const result = await evaluateExplanations(loaded, { telemetry, explainer });

  const thresholdFile = options.thresholds ?? (useGolden && explainer.fake ? GOLDEN_EXPLANATION_THRESHOLDS : undefined);
  let problems: string[] | undefined;
  if (thresholdFile !== undefined) {
    let text: string;
    try {
      text = readFileSync(resolve(thresholdFile), "utf8");
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `Cannot read the thresholds at ${thresholdFile}`, { cause: error });
    }
    problems = explanationThresholdFailures(result, parseExplanationThresholdsText(text));
  }
  stdout(formatExplanationReport(result, problems));

  if (options.writeRecord) {
    const record = buildExplanationRecord({
      result,
      date: options.date,
      versions: { evalApp: options.evalApp, node: process.version, profileSchema: PROFILE_SCHEMA_VERSION, answerSchema: EXPLANATION_ANSWER_SCHEMA_VERSION },
      profile: { profileId: loaded.profile.profileId, profileVersion: loaded.profile.profileVersion },
      dataset: { cases: loaded.cases.length, sha256: loaded.sha256 },
      ai: summarizeAiCalls(calls),
    });
    const file = join(recordDirectory, `${stem}.json`);
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`Run record: ${file}\n`);
    if (calls.length > 0) stdout(`Telemetry: ${telemetryFile}\n`);
  }
  return problems !== undefined && problems.length > 0 ? 1 : 0;
}
