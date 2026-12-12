import { JobRadarError } from "@job-radar/core";

/** The `format` of every export file, so that a file of another kind is recognised and refused. */
export const LOCAL_DATA_FORMAT = "job-radar-export";
/** The structure of the file: `{ format, formatVersion, exportedAt, stores: { <store id>: <data> } }`. A later structure gets a higher number; this one reads up to it. */
export const LOCAL_DATA_VERSION = 1;

/**
 * One kind of local data that an export carries under its `id`. A store judges its own data: `parse` checks a section of a file
 * completely and throws before anything is written, `write` replaces what the store holds with parsed data. An API key is never
 * a store: keys have no section in the file.
 */
export interface LocalDataStore {
  /** Names the section in the file: lower case letters, digits and hyphens, starting with a letter. */
  readonly id: string;
  /** The data to export; undefined when the store holds nothing, so that the file has no section for it. */
  read(): Promise<unknown>;
  /** The data of a file section, checked and normalised. Throws a `JobRadarError` for data this store cannot hold. */
  parse(data: unknown): unknown;
  /** Replaces what the store holds with data that `parse` returned. */
  write(data: unknown): Promise<void>;
}

/** A store for data of type `T`; the registry holds it as a `LocalDataStore`. */
export function localDataStore<T>(store: {
  id: string;
  read(): Promise<T | undefined>;
  parse(data: unknown): T;
  write(data: T): Promise<void>;
}): LocalDataStore {
  return { id: store.id, read: store.read, parse: store.parse, write: (data) => store.write(data as T) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function checkRegistry(stores: readonly LocalDataStore[]): void {
  const seen = new Set<string>();
  for (const { id } of stores) {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new JobRadarError("INVALID_CONFIG", `The local data store id "${id}" is not valid`);
    if (seen.has(id)) throw new JobRadarError("INVALID_CONFIG", `Two local data stores are registered as "${id}"`);
    seen.add(id);
  }
}

/** The text of an export file with the data of every registered store that holds something; `now` is the time of the export in milliseconds. */
export async function exportLocalData(stores: readonly LocalDataStore[], now: number): Promise<string> {
  checkRegistry(stores);
  const sections: Record<string, unknown> = {};
  for (const store of stores) {
    let data: unknown;
    try {
      data = await store.read();
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `The data "${store.id}" cannot be read, so nothing was exported: ${messageOf(error)}`, { cause: error });
    }
    if (data !== undefined) sections[store.id] = data;
  }
  return `${JSON.stringify({ format: LOCAL_DATA_FORMAT, formatVersion: LOCAL_DATA_VERSION, exportedAt: new Date(now).toISOString(), stores: sections }, null, 2)}\n`;
}

/** What an import did: the sections that replaced local data, and the ones in the file that no registered store knows (left out). */
export interface LocalDataImport {
  restored: string[];
  ignored: string[];
}

/**
 * Restores the sections of an export file into the registered stores that have one. The whole file is checked first: a
 * file that is no JSON, not an export, from a newer version, or that holds a section its store cannot take, throws
 * `INVALID_CONFIG` and changes nothing. A store without a section keeps its data; a section without a store is ignored and
 * reported, so that a file from a later version of the app is still usable.
 */
export async function importLocalData(stores: readonly LocalDataStore[], text: string): Promise<LocalDataImport> {
  checkRegistry(stores);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new JobRadarError("INVALID_CONFIG", "The file is not valid JSON");
  }
  if (!isRecord(file) || file["format"] !== LOCAL_DATA_FORMAT) throw new JobRadarError("INVALID_CONFIG", "The file is not a job-radar export");
  const version = file["formatVersion"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new JobRadarError("INVALID_CONFIG", "The file has no valid format version");
  if (version > LOCAL_DATA_VERSION) {
    throw new JobRadarError("INVALID_CONFIG", `The file was written by a newer version of job-radar (format version ${version}; this one reads up to ${LOCAL_DATA_VERSION}): update the app`);
  }
  const sections = file["stores"];
  if (!isRecord(sections)) throw new JobRadarError("INVALID_CONFIG", "The file has no stores section");
  const known = new Map(stores.map((store) => [store.id, store]));
  const checked: { store: LocalDataStore; data: unknown }[] = [];
  for (const [id, section] of Object.entries(sections)) {
    const store = known.get(id);
    if (!store) continue;
    try {
      checked.push({ store, data: store.parse(section) });
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `The data "${id}" in the file cannot be used, nothing was changed: ${messageOf(error)}`, { cause: error });
    }
  }
  const restored: string[] = [];
  for (const { store, data } of checked) {
    try {
      await store.write(data);
    } catch (error) {
      const done = restored.length === 0 ? "nothing was restored" : `already restored: ${restored.join(", ")}`;
      throw new JobRadarError("INVALID_CONFIG", `The data "${store.id}" could not be written (${done}): ${messageOf(error)}`, { cause: error });
    }
    restored.push(store.id);
  }
  return { restored, ignored: Object.keys(sections).filter((id) => !known.has(id)) };
}
