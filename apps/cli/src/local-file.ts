import { readFile } from "node:fs/promises";
import { JobRadarError } from "@job-radar/core";

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function invalidConfig(message: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", message);
}

/**
 * The JSON in one of the user's local files. A file the user named (`named`) must exist; the
 * default file may be absent, which gives `undefined`. `label` names the file in messages, for
 * example "company list".
 */
export async function readLocalJson(label: string, named: string | undefined, defaultPath: string): Promise<{ path: string; value: unknown } | undefined> {
  const path = named || defaultPath;
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw invalidConfig(`Could not read the ${label} ${path}: ${String(error)}`);
    if (named) throw invalidConfig(`The ${label} ${path} does not exist`);
    return undefined;
  }
  try {
    return { path, value: JSON.parse(text) };
  } catch {
    throw invalidConfig(`The ${label} ${path} is not valid JSON`);
  }
}
