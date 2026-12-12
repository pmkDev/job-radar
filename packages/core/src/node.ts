/**
 * Node-only entry of the core (`@job-radar/core/node`). Everything Node-specific in the core goes
 * here, so that the main entry stays usable in browsers and never imports this file.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseAiCallRecord, type AiCallRecord, type AiTelemetrySink } from "./ai-telemetry.js";
import type { CacheStore } from "./cache.js";
import { JobRadarError } from "./errors.js";
import { fetchTransport, type FetchTransportOptions, type Transport } from "./transport.js";

/** The fetch transport for Node: revalidates with `If-*` headers, so sources can answer 304. */
export function nodeTransport(options: Omit<FetchTransportOptions, "revalidation"> = {}): Transport {
  return fetchTransport({ ...options, revalidation: "headers" });
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

const ENTRY_FILE = /^[0-9a-f]{64}\.json$/;

/**
 * A cache store with one file per key in `directory`, which it creates when needed. File names are
 * hashes of the keys. Writes go to a temporary file first, so a reader never sees half an entry.
 */
export function fileCacheStore(directory: string): CacheStore {
  const fileOf = (key: string) => join(directory, `${createHash("sha256").update(key).digest("hex")}.json`);
  return {
    async get(key) {
      try {
        return await readFile(fileOf(key), "utf8");
      } catch (error) {
        if (isMissingFile(error)) return undefined;
        throw error;
      }
    },
    async set(key, value) {
      await mkdir(directory, { recursive: true });
      const file = fileOf(key);
      const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        await writeFile(temporary, value);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    /** Only looks at files named like its own entries; anything else in the directory stays. */
    async prune(isExpired) {
      let names: string[];
      try {
        names = await readdir(directory);
      } catch (error) {
        if (isMissingFile(error)) return;
        throw error;
      }
      for (const name of names.filter((candidate) => ENTRY_FILE.test(candidate))) {
        const file = join(directory, name);
        try {
          if (isExpired(await readFile(file, "utf8"))) await rm(file, { force: true });
        } catch {
          // A file that cannot be read or removed stays; it does not stop the others.
        }
      }
    },
  };
}

export interface CacheDirectoryOptions {
  /** Defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Defaults to `process.platform`. */
  platform?: NodeJS.Platform;
  /** The user's home directory; defaults to the one of the current user. */
  home?: string;
}

/**
 * Where the cache lives by default, the same whatever the working directory is. `JOB_RADAR_CACHE_DIR`
 * overrides it. Otherwise by the conventions of the platform: `$XDG_CACHE_HOME/job-radar` or
 * `~/.cache/job-radar` on Linux and other Unix systems, `~/Library/Caches/job-radar` on macOS and
 * `%LOCALAPPDATA%\job-radar\cache` on Windows.
 */
export function defaultCacheDirectory({ env = process.env, platform = process.platform, home }: CacheDirectoryOptions = {}): string {
  const homeDirectory = () => home ?? homedir();
  const override = env["JOB_RADAR_CACHE_DIR"];
  if (override) return resolve(override);
  if (platform === "win32") return join(env["LOCALAPPDATA"] || join(homeDirectory(), "AppData", "Local"), "job-radar", "cache");
  if (platform === "darwin") return join(homeDirectory(), "Library", "Caches", "job-radar");
  // The XDG specification says a relative XDG_CACHE_HOME is invalid and to be ignored.
  const xdg = env["XDG_CACHE_HOME"];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homeDirectory(), ".cache"), "job-radar");
}

/** The environment file that holds the user's keys: `JOB_RADAR_ENV_FILE`, or `.env` in the data directory (ignored by git). */
export function envFilePath(env: Readonly<Record<string, string | undefined>>, directory: string): string {
  return env["JOB_RADAR_ENV_FILE"]?.trim() || join(directory, ".env");
}

/**
 * Reads the environment file into `process.env` with Node's env-file support, so that the CLI and the
 * MCP server see the keys `job-radar setup` saved. Variables that are already set win; a missing file is fine.
 */
export function loadEnvFile(path: string): void {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if (isMissingFile(error)) return;
    throw new JobRadarError("INVALID_CONFIG", `Could not read the environment file ${path}`);
  }
}

/**
 * A telemetry sink that appends each record as one JSON line to `file`, creating its folder when needed. Put the file
 * in an ignored folder (such as `.job-radar/`), never in a tracked one. The records hold no prompt, answer or key (see
 * `AiCallRecord`). Each record is one `appendFileSync` that starts a new line, so a crash can leave at most one line partly
 * written and the next record still starts on a fresh line; `readTelemetryFile` skips the damaged line and blank lines. A write that fails throws, which the instrumented provider
 * ignores, so telemetry never breaks a call.
 */
export function jsonlTelemetrySink(file: string): AiTelemetrySink {
  return {
    record(call) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, `\n${JSON.stringify(call)}`);
    },
  };
}

/**
 * Reads the records of a telemetry file, in order. A line that is not a complete record (a partly written last line, a
 * stray line) is skipped. A missing file holds no records.
 */
export async function readTelemetryFile(file: string): Promise<AiCallRecord[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
  const records: AiCallRecord[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const record = parseAiCallRecord(value);
    if (record) records.push(record);
  }
  return records;
}
