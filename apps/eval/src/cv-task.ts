import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CV_ANSWER_SCHEMA_VERSION, JobRadarError, PROFILE_SCHEMA_VERSION, summarizeAiCalls, type AiCallRecord, type AiTelemetrySink } from "@job-radar/core";
import { jsonlTelemetrySink } from "@job-radar/core/node";
import { loadCvDataset } from "./cv-dataset.js";
import { evaluateCvs } from "./cv-eval.js";
import { buildCvRecord } from "./cv-record.js";
import { formatCvReport } from "./cv-report.js";
import { cvThresholdFailures, parseCvThresholdsText } from "./cv-thresholds.js";
import { runFileStem, runTelemetryFileName } from "./run-record.js";

/** The invented CV dataset of the core's tests: the default dataset of the CV task, measured against the committed thresholds. */
export const GOLDEN_CV_DATASET = fileURLToPath(new URL("../../../packages/core/test/fixtures/cv-dataset/", import.meta.url));

/** The thresholds for the CV task with the fake CV model on the invented CV dataset. */
export const GOLDEN_CV_THRESHOLDS = fileURLToPath(new URL("../thresholds/cv-golden.json", import.meta.url));

export interface CvTaskOptions {
  /** A dataset folder or cases file; the invented CV dataset when absent. */
  dataset?: string;
  profile?: string;
  /** Thresholds to check; the committed ones when absent and the dataset is the invented one. */
  thresholds?: string;
  writeRecord: boolean;
  recordDirectory: string;
  date: Date;
  evalApp: string;
}

/** Runs the CV task, prints its report, writes the run record, and returns the exit code (1 when a threshold is missed or a control case is not caught, with or without thresholds). */
export async function runCvTask(options: CvTaskOptions, stdout: (text: string) => void): Promise<number> {
  const useGolden = options.dataset === undefined;
  const loaded = loadCvDataset(options.dataset ?? GOLDEN_CV_DATASET, options.profile);
  const calls: AiCallRecord[] = [];
  const recordDirectory = resolve(options.recordDirectory);
  const run = { date: options.date.toISOString(), stage: "cv", search: false };
  const telemetryFile = options.writeRecord ? join(recordDirectory, runTelemetryFileName(run)) : undefined;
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
  const result = await evaluateCvs(loaded, { telemetry });

  const thresholdFile = options.thresholds ?? (useGolden ? GOLDEN_CV_THRESHOLDS : undefined);
  let problems: string[] | undefined;
  if (thresholdFile !== undefined) {
    let text: string;
    try {
      text = readFileSync(resolve(thresholdFile), "utf8");
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `Cannot read the thresholds at ${thresholdFile}`, { cause: error });
    }
    problems = cvThresholdFailures(result, parseCvThresholdsText(text));
  }
  stdout(formatCvReport(result, problems));
  const controlMissed = result.controls.caught < result.controls.cases;
  // Without a thresholds file nothing else reports a missed control case, and the metric would then miss unsupported lines.
  if (controlMissed && problems === undefined) stdout(`FAILED: the check caught ${result.controls.caught} of ${result.controls.cases} control cases with a deliberately unsupported line\n`);

  if (options.writeRecord) {
    const record = buildCvRecord({
      result,
      date: options.date,
      versions: { evalApp: options.evalApp, node: process.version, profileSchema: PROFILE_SCHEMA_VERSION, answerSchema: CV_ANSWER_SCHEMA_VERSION },
      profile: { profileId: loaded.profile.profileId, profileVersion: loaded.profile.profileVersion },
      dataset: { cases: loaded.cases.length, sha256: loaded.sha256 },
      ai: summarizeAiCalls(calls),
    });
    const file = join(recordDirectory, `${runFileStem(run)}.json`);
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`Run record: ${file}\n`);
    if (calls.length > 0) stdout(`Telemetry: ${telemetryFile}\n`);
  }
  return controlMissed || (problems !== undefined && problems.length > 0) ? 1 : 0;
}
