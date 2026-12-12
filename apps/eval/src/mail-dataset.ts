import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { applicationFor, JobRadarError, MAIL_CLASSES, type Application, type MailClass } from "@job-radar/core";

export const MAIL_DATASET_FILE_NAME = "mails.json";
export const MAIL_DATASET_SCHEMA_VERSION = 1;

/** The languages of the golden mails: every class and every edge case must appear in each. */
export const MAIL_LANGUAGES = ["de", "en"] as const;
export type MailLanguage = (typeof MAIL_LANGUAGES)[number];

/** The edge cases of the golden mails: an automatic reply, a rejection that says "maybe later", and a mail that names no company. */
export const MAIL_EDGE_CASES = ["auto-reply", "maybe-later", "no-company"] as const;
export type MailEdgeCase = (typeof MAIL_EDGE_CASES)[number];

/** What a correct classification and match of a mail look like. */
export interface MailExpectation {
  mailClass: MailClass;
  /** The company as the mail writes it; null when the mail names none. */
  company: string | null;
  /** The role as the mail writes it; null when the mail names none. */
  role: string | null;
  /** The application the mail is about; null when it belongs to none (or names nothing that could tell). */
  applicationId: string | null;
}

/** What the fake classifier answers differently from `expected`, so that the report has errors to count. */
export interface FakeMailAnswer {
  class?: MailClass;
  company?: string | null;
  role?: string | null;
  confidence?: number;
}

export interface EvalMail {
  /** A placeholder id such as `mail-en-01`. */
  id: string;
  language: MailLanguage;
  edgeCases: MailEdgeCase[];
  /** The invented mail as it would be pasted: with addresses, phone numbers and a signature. */
  text: string;
  expected: MailExpectation;
  /** Invented strings (addresses, phone numbers, streets, names of the signature) that must not reach a provider. */
  sensitive: string[];
  fake?: FakeMailAnswer;
}

export interface MailEvalDataset {
  applications: Application[];
  mails: EvalMail[];
  sha256: string;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid mail dataset: ${where}: ${detail}`);

function fieldsAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function stringAt(where: string, fields: Fields, name: string): string {
  const value = fields[name];
  if (typeof value !== "string" || value.trim() === "") throw invalid(`${where}.${name}`, "expected a non-empty string");
  return value;
}

function nullableStringAt(where: string, fields: Fields, name: string): string | null {
  return fields[name] === null ? null : stringAt(where, fields, name);
}

function listAt(where: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) throw invalid(where, "expected a list");
  return value;
}

function oneOf<T extends string>(where: string, value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw invalid(where, `expected one of ${allowed.join(", ")}`);
  return found;
}

function parseFake(where: string, value: unknown): FakeMailAnswer {
  const fields = fieldsAt(where, value);
  const fake: FakeMailAnswer = {};
  if (fields["class"] !== undefined) fake.class = oneOf(`${where}.class`, fields["class"], MAIL_CLASSES);
  if (fields["company"] !== undefined) fake.company = nullableStringAt(where, fields, "company");
  if (fields["role"] !== undefined) fake.role = nullableStringAt(where, fields, "role");
  if (fields["confidence"] !== undefined) {
    const confidence = fields["confidence"];
    if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) throw invalid(`${where}.confidence`, "expected a number from 0 to 1");
    fake.confidence = confidence;
  }
  return fake;
}

/** The dataset from the text of a `mails.json`. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseMailDatasetText(text: string): Omit<MailEvalDataset, "sha256"> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("mails", "the file is not valid JSON");
  }
  const root = fieldsAt("mails", value);
  if (root["schemaVersion"] !== MAIL_DATASET_SCHEMA_VERSION) throw invalid("mails.schemaVersion", `expected ${MAIL_DATASET_SCHEMA_VERSION}`);
  const applicationIds = new Set<string>();
  const applications = listAt("mails.applications", root["applications"]).map((entry, index) => {
    const where = `mails.applications[${index}]`;
    const fields = fieldsAt(where, entry);
    const id = stringAt(where, fields, "id");
    if (applicationIds.has(id)) throw invalid(`${where}.id`, `"${id}" is used twice`);
    applicationIds.add(id);
    try {
      return applicationFor({
        snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: stringAt(where, fields, "company"), title: stringAt(where, fields, "title"), locations: [], workModel: "unknown", remote: false },
        text: undefined,
        appliedOn: stringAt(where, fields, "appliedOn"),
      });
    } catch (error) {
      if (error instanceof JobRadarError) throw invalid(where, error.message);
      throw error;
    }
  });
  const mailIds = new Set<string>();
  const mails = listAt("mails.mails", root["mails"]).map((entry, index): EvalMail => {
    const where = `mails.mails[${index}]`;
    const fields = fieldsAt(where, entry);
    const id = stringAt(where, fields, "id");
    if (mailIds.has(id)) throw invalid(`${where}.id`, `"${id}" is used twice`);
    mailIds.add(id);
    const expected = fieldsAt(`${where}.expected`, fields["expected"]);
    const applicationId = nullableStringAt(`${where}.expected`, expected, "applicationId");
    if (applicationId !== null && !applicationIds.has(applicationId)) throw invalid(`${where}.expected.applicationId`, `there is no application "${applicationId}"`);
    return {
      id,
      language: oneOf(`${where}.language`, fields["language"], MAIL_LANGUAGES),
      edgeCases: listAt(`${where}.edgeCases`, fields["edgeCases"]).map((edgeCase, at) => oneOf(`${where}.edgeCases[${at}]`, edgeCase, MAIL_EDGE_CASES)),
      text: stringAt(where, fields, "text"),
      expected: {
        mailClass: oneOf(`${where}.expected.mailClass`, expected["mailClass"], MAIL_CLASSES),
        company: nullableStringAt(`${where}.expected`, expected, "company"),
        role: nullableStringAt(`${where}.expected`, expected, "role"),
        applicationId,
      },
      sensitive: listAt(`${where}.sensitive`, fields["sensitive"]).map((secret, at) => stringAt(`${where}.sensitive`, { [at]: secret }, String(at))),
      ...(fields["fake"] === undefined ? {} : { fake: parseFake(`${where}.fake`, fields["fake"]) }),
    };
  });
  if (mails.length === 0) throw invalid("mails.mails", "expected a non-empty list");
  return { applications, mails };
}

/**
 * Reads a mail dataset from a folder (with `mails.json`) or from a mails file. Throws `INVALID_CONFIG` for a missing or
 * invalid file.
 */
export function loadMailDataset(path: string): MailEvalDataset {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The dataset ${target} does not exist`);
  const file = statSync(target).isDirectory() ? join(target, MAIL_DATASET_FILE_NAME) : target;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the mails at ${file}`, { cause: error });
  }
  return { ...parseMailDatasetText(text), sha256: createHash("sha256").update(text).digest("hex") };
}
