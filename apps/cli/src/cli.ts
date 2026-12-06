import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { JobRadarError, type CacheStore, type Transport } from "@job-radar/core";
import { fileCacheStore, nodeTransport } from "@job-radar/core/node";
import { resolvePosting } from "@job-radar/sources";
import { DEFAULT_DATA_DIRECTORY, runSnapshot } from "./snapshot.js";

/** Where the CLI keeps its cache, relative to the working directory. Ignored by git. */
export const DEFAULT_CACHE_DIRECTORY = `${DEFAULT_DATA_DIRECTORY}/cache`;

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Replaces the default Node transport, so tests run without a network. */
  transport?: Transport;
  /** Replaces the file cache in the `cache` folder of the data directory. */
  cache?: CacheStore;
  /** Replaces `process.env` for the `snapshot` options. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the local data directory `.job-radar` (company list, snapshot, cache). */
  directory?: string;
  /** Replaces the clock, in milliseconds. */
  now?: () => number;
}

const USAGE = "usage: job-radar <posting-url>\n       job-radar snapshot\n";
const SNAPSHOT_USAGE = "usage: job-radar snapshot\n";

/** The exit code for a failure: 2 for a configuration the user has to fix, 1 otherwise. */
function failureCode(error: JobRadarError): number {
  return error.code === "INVALID_CONFIG" ? 2 : 1;
}

/** Runs the CLI and returns the exit code: 0 success, 1 fetch failed, 2 wrong usage or invalid configuration. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  const [first, ...extra] = args;
  const directory = io.directory ?? DEFAULT_DATA_DIRECTORY;
  try {
    if (first === "snapshot") {
      if (extra.length > 0) {
        io.stderr(SNAPSHOT_USAGE);
        return 2;
      }
      return await runSnapshot({
        stdout: io.stdout,
        env: io.env ?? process.env,
        directory,
        transport: io.transport ?? nodeTransport(),
        cache: io.cache ?? fileCacheStore(`${directory}/cache`),
        now: io.now ?? Date.now,
      });
    }
    if (!first || extra.length > 0) {
      io.stderr(USAGE);
      return 2;
    }
    const posting = await resolvePosting(first, {
      transport: io.transport ?? nodeTransport(),
      cache: { store: io.cache ?? fileCacheStore(`${directory}/cache`) },
    });
    io.stdout(`${JSON.stringify(posting, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return failureCode(error);
    }
    throw error;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  process.exitCode = await runCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
