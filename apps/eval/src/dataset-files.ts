import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { JobRadarError, parseApplicationDataset, parseLabelDatasetText, parseOutcomeDatasetText, parseProfileText, type Application, type LabelDataset, type OutcomeDataset, type Profile } from "@job-radar/core";

/** A dataset as read from disk: the ratings, the profile whose variants they rate, and a hash of the ratings file. */
export interface LoadedDataset {
  dataset: LabelDataset;
  profile: Profile;
  sha256: string;
}

export const DATASET_FILE_NAME = "labels.json";
export const PROFILE_FILE_NAME = "profile.json";
export const OUTCOMES_FILE_NAME = "outcomes.json";

/** The ignored folder for real datasets, in the repository root. */
export const LOCAL_DATASETS_FOLDER = join("datasets", "local");

function readText(path: string, what: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the ${what} at ${path}`, { cause: error });
  }
}

/** The path of a dataset kept in the ignored local folder; a name that leaves the folder is refused. */
export function localDatasetPath(root: string, name?: string): string {
  const folder = join(root, LOCAL_DATASETS_FOLDER);
  if (name === undefined) return folder;
  if (name === "" || name === "." || name === ".." || basename(name) !== name) {
    throw new JobRadarError("INVALID_OPTION", `The local dataset name must be a single folder or file name in ${LOCAL_DATASETS_FOLDER}, not "${name}"`);
  }
  return join(folder, name);
}

/**
 * Reads a dataset from a folder (with `labels.json` and `profile.json`) or from a dataset file; the profile of a file is
 * `profileFile` or the `profile.json` next to it. Throws `INVALID_CONFIG` for a missing file and `INVALID_LABEL` or
 * `INVALID_PROFILE` for content that cannot be read.
 */
export function loadDataset(path: string, profileFile?: string): LoadedDataset {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The dataset ${target} does not exist`);
  const folder = statSync(target).isDirectory();
  const datasetFile = folder ? join(target, DATASET_FILE_NAME) : target;
  const text = readText(datasetFile, "dataset");
  const profile = parseProfileText(readText(profileFile === undefined ? join(folder ? target : dirname(target), PROFILE_FILE_NAME) : resolve(profileFile), "profile"));
  return { dataset: parseLabelDatasetText(text), profile, sha256: createHash("sha256").update(text).digest("hex") };
}

/** The outcomes of the applications as read from disk, with the profile whose variants they are for. */
export interface LoadedOutcomes {
  dataset: OutcomeDataset;
  profile: Profile;
}

/**
 * Reads an outcome dataset from a folder (with `outcomes.json` and `profile.json`) or from a file; the profile of a file is
 * `profileFile` or the `profile.json` next to it. Throws `INVALID_CONFIG` for a missing file and `INVALID_APPLICATION` or
 * `INVALID_PROFILE` for content that cannot be read.
 */
export function loadOutcomes(path: string, profileFile?: string): LoadedOutcomes {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The outcomes ${target} do not exist`);
  const folder = statSync(target).isDirectory();
  const file = folder ? join(target, OUTCOMES_FILE_NAME) : target;
  const text = readText(file, "outcomes");
  const profile = parseProfileText(readText(profileFile === undefined ? join(folder ? target : dirname(target), PROFILE_FILE_NAME) : resolve(profileFile), "profile"));
  return { dataset: parseOutcomeDatasetText(text), profile };
}

/**
 * Reads the applications from the file of the application store (`{ schemaVersion, applications }`) or from an export of
 * all data, whose `stores.applications` holds them. Throws `INVALID_CONFIG` for a file that cannot be read and
 * `INVALID_APPLICATION` for content that is not an application history.
 */
export function loadApplications(path: string): Application[] {
  const target = resolve(path);
  if (!existsSync(target)) throw new JobRadarError("INVALID_CONFIG", `The applications file ${target} does not exist`);
  let value: unknown;
  try {
    value = JSON.parse(readText(target, "applications file"));
  } catch (error) {
    if (error instanceof JobRadarError) throw error;
    throw new JobRadarError("INVALID_APPLICATION", `Invalid application data: the file ${target} is not valid JSON`, { cause: error });
  }
  const stores = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["stores"] : undefined;
  const section = typeof stores === "object" && stores !== null ? (stores as Record<string, unknown>)["applications"] : undefined;
  return parseApplicationDataset(section ?? value).applications;
}
