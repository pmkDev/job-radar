import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { JobRadarError, type CacheStore, type Transport } from "@job-radar/core";
import { fileCacheStore, nodeTransport } from "@job-radar/core/node";
import { resolvePosting } from "@job-radar/sources";

/** Where the CLI keeps its cache, relative to the working directory. Ignored by git. */
export const DEFAULT_CACHE_DIRECTORY = ".job-radar/cache";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Replaces the default Node transport, so tests run without a network. */
  transport?: Transport;
  /** Replaces the file cache in `DEFAULT_CACHE_DIRECTORY`. */
  cache?: CacheStore;
}

const USAGE = "usage: job-radar <posting-url>\n";

/** Runs the CLI and returns the exit code: 0 success, 1 fetch failed, 2 wrong usage. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  const [url, ...extra] = args;
  if (!url || extra.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  try {
    const posting = await resolvePosting(url, {
      transport: io.transport ?? nodeTransport(),
      cache: { store: io.cache ?? fileCacheStore(DEFAULT_CACHE_DIRECTORY) },
    });
    io.stdout(`${JSON.stringify(posting, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return 1;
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
