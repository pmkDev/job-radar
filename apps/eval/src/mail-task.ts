import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JobRadarError, summarizeAiCalls, type AiCallRecord, type AiTelemetrySink } from "@job-radar/core";
import { jsonlTelemetrySink } from "@job-radar/core/node";
import { loadMailDataset } from "./mail-dataset.js";
import { evaluateMails, fakeMailClassifier, type MailClassifier } from "./mail-eval.js";
import { buildMailRecord } from "./mail-record.js";
import { formatMailReport } from "./mail-report.js";
import { mailThresholdFailures, parseMailThresholdsText } from "./mail-thresholds.js";
import { runFileStem, runTelemetryFileName } from "./run-record.js";

/** The invented mail dataset of the core's tests: the default dataset of the mail task, measured against the committed thresholds. */
export const GOLDEN_MAIL_DATASET = fileURLToPath(new URL("../../../packages/core/test/fixtures/mail-dataset/", import.meta.url));

/** The thresholds picked from the first measurement of the mail task with the fake classifier on the invented mail dataset. */
export const GOLDEN_MAIL_THRESHOLDS = fileURLToPath(new URL("../thresholds/mail-golden.json", import.meta.url));

export interface MailTaskOptions {
  /** A dataset folder or mails file; the invented mail dataset when absent. */
  dataset?: string;
  /** Thresholds to check; the committed ones when absent, the dataset is the invented one and the classifier is the fake one. */
  thresholds?: string;
  /** The classifier; the fake one when absent. */
  classifier?: MailClassifier;
  writeRecord: boolean;
  recordDirectory: string;
  date: Date;
  evalApp: string;
}

/** Runs the mail task, prints its report, writes the run record, and returns the exit code (1 when a threshold is missed). */
export async function runMailTask(options: MailTaskOptions, stdout: (text: string) => void): Promise<number> {
  const classifier = options.classifier ?? fakeMailClassifier();
  const loaded = loadMailDataset(options.dataset ?? GOLDEN_MAIL_DATASET);
  const calls: AiCallRecord[] = [];
  const recordDirectory = resolve(options.recordDirectory);
  const run = { date: options.date.toISOString(), stage: "mail-classification", search: false };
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
  const result = await evaluateMails(loaded, { classifier, telemetry });

  // The committed limits were picked for the fake classifier on the invented dataset; a real model or another dataset is checked only against limits the user names.
  const thresholdFile = options.thresholds ?? (options.dataset === undefined && classifier.fake ? GOLDEN_MAIL_THRESHOLDS : undefined);
  let problems: string[] | undefined;
  if (thresholdFile !== undefined) {
    let text: string;
    try {
      text = readFileSync(resolve(thresholdFile), "utf8");
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `Cannot read the thresholds at ${thresholdFile}`, { cause: error });
    }
    problems = mailThresholdFailures(result, parseMailThresholdsText(text));
  }
  stdout(formatMailReport(result, problems));

  if (options.writeRecord) {
    const record = buildMailRecord({
      result,
      date: options.date,
      versions: { evalApp: options.evalApp, node: process.version },
      dataset: { mails: loaded.mails.length, applications: loaded.applications.length, sha256: loaded.sha256 },
      ai: summarizeAiCalls(calls),
    });
    const file = join(recordDirectory, `${runFileStem(run)}.json`);
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`Run record: ${file}\n`);
    if (calls.length > 0) stdout(`Telemetry: ${telemetryFile}\n`);
  }
  return problems !== undefined && problems.length > 0 ? 1 : 0;
}
