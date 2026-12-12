import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { JobRadarError, parseLabelDatasetText, parseProfileText, type LabelDataset, type Profile } from "@job-radar/core";

/** A dataset as read from disk: the ratings, the profile whose variants they rate, and a hash of the ratings file. */
export interface LoadedDataset {
  dataset: LabelDataset;
  profile: Profile;
  sha256: string;
}

export const DATASET_FILE_NAME = "labels.json";
export const PROFILE_FILE_NAME = "profile.json";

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
