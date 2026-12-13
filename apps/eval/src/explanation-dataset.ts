import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { JobRadarError, parseProfileText, RATINGS, type Profile, type Rating } from "@job-radar/core";
import { PROFILE_FILE_NAME } from "./dataset-files.js";
import { loadLabelledStatements, STATEMENTS_FILE_NAME, type LabelledStatement } from "./judge-calibration.js";

export const EXPLANATION_CASES_FILE_NAME = "cases.json";
export const EXPLANATION_DATASET_SCHEMA_VERSION = 1;

/** How often the same posting is explained: the consistency is measured over three runs. */
export const EXPLANATION_RUNS = 3;

/** One answer the fake provider gives: the JSON object the model would return, or raw text (to script an answer that is not JSON). */
export type ScriptedAnswer = Record<string, unknown> | string;

/** An invented posting, rated for one variant of the profile, with the scripted answers of every run. */
export interface ExplanationCase {
  /** A placeholder id such as `case-01`. */
  id: string;
  variantId: string;
  posting: { title: string; company: string; text: string };
  /** The user's 0-to-3 rating of the posting for the variant; absent when the posting is not labelled. */
  rating?: Rating;
  /** One entry per run of the same posting; a run lists the answers to the request and to its repair request. */
  runs: ScriptedAnswer[][];
}

export interface ExplanationEvalDataset {
  cases: ExplanationCase[];
  profile: Profile;
  /** Invented statements labelled by hand (`statements.json` beside the cases), for the judge's calibration; absent when the dataset has none. */
  statements?: LabelledStatement[];
  sha256: string;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid explanation dataset: ${where}: ${detail}`);

function fieldsAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function stringAt(where: string, fields: Fields, name: string): string {
  const value = fields[name];
  if (typeof value !== "string" || value.trim() === "") throw invalid(`${where}.${name}`, "expected a non-empty string");
  return value;
}

function ratingAt(where: string, value: unknown): Rating | undefined {
  if (value === undefined) return undefined;
  const rating = RATINGS.find((candidate) => candidate === value);
  if (rating === undefined) throw invalid(where, `expected a rating from ${RATINGS[0]} to ${RATINGS[RATINGS.length - 1]}`);
  return rating;
}

/** Cases from the text of a `cases.json`. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseExplanationCasesText(text: string, profile: Profile): ExplanationCase[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("cases", "the file is not valid JSON");
  }
  const root = fieldsAt("cases", value);
  if (root["schemaVersion"] !== EXPLANATION_DATASET_SCHEMA_VERSION) throw invalid("cases.schemaVersion", `expected ${EXPLANATION_DATASET_SCHEMA_VERSION}`);
  const list = root["cases"];
  if (!Array.isArray(list) || list.length === 0) throw invalid("cases.cases", "expected a non-empty list");
  const ids = new Set<string>();
  return list.map((entry: unknown, index) => {
    const where = `cases.cases[${index}]`;
    const fields = fieldsAt(where, entry);
    const id = stringAt(where, fields, "id");
    if (ids.has(id)) throw invalid(`${where}.id`, `"${id}" is used twice`);
    ids.add(id);
    const variantId = stringAt(where, fields, "variantId");
    if (!profile.variants.some((variant) => variant.id === variantId)) throw invalid(`${where}.variantId`, `the profile has no variant "${variantId}"`);
    const posting = fieldsAt(`${where}.posting`, fields["posting"]);
    const runs = fields["runs"];
    if (!Array.isArray(runs) || runs.length !== EXPLANATION_RUNS) throw invalid(`${where}.runs`, `expected ${EXPLANATION_RUNS} runs of the same posting`);
    const rating = ratingAt(`${where}.rating`, fields["rating"]);
    return {
      id,
      variantId,
      ...(rating === undefined ? {} : { rating }),
      posting: { title: stringAt(`${where}.posting`, posting, "title"), company: stringAt(`${where}.posting`, posting, "company"), text: stringAt(`${where}.posting`, posting, "text") },
      runs: runs.map((run: unknown, runIndex) => {
        if (!Array.isArray(run) || run.length === 0 || run.length > 2) throw invalid(`${where}.runs[${runIndex}]`, "expected one or two scripted answers (the answer and its repair)");
        return run.map((answer: unknown, answerIndex): ScriptedAnswer => {
          if (typeof answer === "string") return answer;
          if (typeof answer === "object" && answer !== null && !Array.isArray(answer)) return answer as Fields;
          throw invalid(`${where}.runs[${runIndex}][${answerIndex}]`, "expected an object or a string");
        });
      }),
    };
  });
}

export function readText(path: string, what: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the ${what} at ${path}`, { cause: error });
  }
}

/**
 * Reads an explanation dataset from a folder (with `cases.json` and `profile.json`) or from a cases file; the profile of
 * a file is `profileFile` or the `profile.json` next to it. Throws `INVALID_CONFIG` for a missing or invalid file and
 * `INVALID_PROFILE` for a profile that cannot be read.
 */
export function loadExplanationDataset(path: string, profileFile?: string): ExplanationEvalDataset {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The dataset ${target} does not exist`);
  const folder = statSync(target).isDirectory();
  const text = readText(folder ? join(target, EXPLANATION_CASES_FILE_NAME) : target, "explanation cases");
  const profile = parseProfileText(readText(profileFile === undefined ? join(folder ? target : dirname(target), PROFILE_FILE_NAME) : resolve(profileFile), "profile"));
  const statements = loadLabelledStatements(join(folder ? target : dirname(target), STATEMENTS_FILE_NAME));
  return { cases: parseExplanationCasesText(text, profile), profile, ...(statements === undefined ? {} : { statements }), sha256: createHash("sha256").update(text).digest("hex") };
}
