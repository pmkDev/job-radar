import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { JobRadarError, parseProfileText, type Profile } from "@job-radar/core";
import { PROFILE_FILE_NAME } from "./dataset-files.js";
import { readText } from "./explanation-dataset.js";

export const CV_CASES_FILE_NAME = "cases.json";
export const CV_DATASET_SCHEMA_VERSION = 1;

/** An invented posting for one variant of the profile, with the one answer the fake CV model gives. */
export interface CvCase {
  /** A placeholder id such as `cv-01`. */
  id: string;
  variantId: string;
  /** A control case holds a deliberately unsupported line: it proves the metric catches one and is not counted in the measured CVs. */
  control: boolean;
  posting: { title: string; company: string; text: string };
  /** The must-have terms of the posting, as its explanation would list them; the keyword coverage is measured against them. */
  mustHaveTerms: string[];
  /** The scripted answer: the JSON object the model would return. */
  answer: Record<string, unknown>;
}

export interface CvEvalDataset {
  cases: CvCase[];
  profile: Profile;
  sha256: string;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid CV dataset: ${where}: ${detail}`);

function fieldsAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function stringAt(where: string, fields: Fields, name: string): string {
  const value = fields[name];
  if (typeof value !== "string" || value.trim() === "") throw invalid(`${where}.${name}`, "expected a non-empty string");
  return value;
}

/** Cases from the text of a `cases.json`. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseCvCasesText(text: string, profile: Profile): CvCase[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("cases", "the file is not valid JSON");
  }
  const root = fieldsAt("cases", value);
  if (root["schemaVersion"] !== CV_DATASET_SCHEMA_VERSION) throw invalid("cases.schemaVersion", `expected ${CV_DATASET_SCHEMA_VERSION}`);
  const list = root["cases"];
  if (!Array.isArray(list) || list.length === 0) throw invalid("cases.cases", "expected a non-empty list");
  const ids = new Set<string>();
  return list.map((entry: unknown, index): CvCase => {
    const where = `cases.cases[${index}]`;
    const fields = fieldsAt(where, entry);
    const id = stringAt(where, fields, "id");
    if (ids.has(id)) throw invalid(`${where}.id`, `"${id}" is used twice`);
    ids.add(id);
    const variantId = stringAt(where, fields, "variantId");
    if (!profile.variants.some((variant) => variant.id === variantId)) throw invalid(`${where}.variantId`, `the profile has no variant "${variantId}"`);
    const control = fields["control"];
    if (control !== undefined && typeof control !== "boolean") throw invalid(`${where}.control`, "expected true or false");
    const posting = fieldsAt(`${where}.posting`, fields["posting"]);
    const terms = fields["mustHaveTerms"];
    if (!Array.isArray(terms) || terms.some((term) => typeof term !== "string")) throw invalid(`${where}.mustHaveTerms`, "expected a list of strings");
    return {
      id,
      variantId,
      control: control === true,
      posting: { title: stringAt(`${where}.posting`, posting, "title"), company: stringAt(`${where}.posting`, posting, "company"), text: stringAt(`${where}.posting`, posting, "text") },
      mustHaveTerms: terms as string[],
      answer: fieldsAt(`${where}.answer`, fields["answer"]),
    };
  });
}

/**
 * Reads a CV dataset from a folder (with `cases.json` and `profile.json`) or from a cases file; the profile of a file is
 * `profileFile` or the `profile.json` next to it. Throws `INVALID_CONFIG` for a missing or invalid file and
 * `INVALID_PROFILE` for a profile that cannot be read.
 */
export function loadCvDataset(path: string, profileFile?: string): CvEvalDataset {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The dataset ${target} does not exist`);
  const folder = statSync(target).isDirectory();
  const text = readText(folder ? join(target, CV_CASES_FILE_NAME) : target, "CV cases");
  const profile = parseProfileText(readText(profileFile === undefined ? join(folder ? target : dirname(target), PROFILE_FILE_NAME) : resolve(profileFile), "profile"));
  return { cases: parseCvCasesText(text, profile), profile, sha256: createHash("sha256").update(text).digest("hex") };
}
