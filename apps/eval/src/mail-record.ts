import type { AiCallTotals } from "@job-radar/core";
import type { MailEvalResult } from "./mail-eval.js";
import type { RunVersions } from "./run-record.js";

export const MAIL_RECORD_SCHEMA_VERSION = 1;

/** The versions a mail run depends on: those of an explanation run, without an answer schema of its own. */
export type MailRunVersions = Pick<RunVersions, "evalApp" | "node">;

export interface MailRecordInput {
  result: MailEvalResult;
  date: Date;
  versions: MailRunVersions;
  /** Counts and a hash of the mails file, never its content. */
  dataset: { mails: number; applications: number; sha256: string };
  ai: AiCallTotals;
}

/**
 * What one mail classification run leaves behind, in the form of the other run records (schema version, task, date,
 * versions, model and prompt, dataset hash, metrics and the totals of the AI calls): counts and rates only, no mail,
 * company, role or address of the dataset. `measuresModel` is false for the fake classifier.
 */
export interface MailRunRecord {
  schemaVersion: typeof MAIL_RECORD_SCHEMA_VERSION;
  task: "mail-classification";
  /** ISO 8601, UTC. */
  date: string;
  versions: MailRunVersions;
  /** `fake-mail-classifier` or the real provider's id. */
  provider: string;
  model: string;
  /** False when the classifier is the fake one: the numbers then say nothing about a model. */
  measuresModel: boolean;
  /** How the model was reached: `api`, `claude-code` (Claude Code headless with a subscription token; not comparable 1:1 with an API run) or `fake`. */
  transport: string;
  promptVersion: string;
  dataset: MailRecordInput["dataset"];
  languages: MailEvalResult["languages"];
  outcomes: MailEvalResult["outcomes"];
  textCut: number;
  classAccuracy: MailEvalResult["classAccuracy"];
  company: MailEvalResult["company"];
  role: MailEvalResult["role"];
  match: MailEvalResult["match"];
  redaction: MailEvalResult["redaction"];
  /** The AI calls of the run, summed from the telemetry lines written beside the record. */
  ai: AiCallTotals;
}

export function buildMailRecord({ result, date, versions, dataset, ai }: MailRecordInput): MailRunRecord {
  return {
    schemaVersion: MAIL_RECORD_SCHEMA_VERSION,
    task: "mail-classification",
    date: date.toISOString(),
    versions,
    provider: result.providerId,
    model: result.model,
    measuresModel: !result.fake,
    transport: result.transport,
    promptVersion: result.promptVersion,
    dataset,
    languages: result.languages,
    outcomes: result.outcomes,
    textCut: result.textCut,
    classAccuracy: result.classAccuracy,
    company: result.company,
    role: result.role,
    match: result.match,
    redaction: result.redaction,
    ai,
  };
}
