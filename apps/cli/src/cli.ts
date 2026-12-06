import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { JobRadarError, type CacheStore, type Transport } from "@job-radar/core";
import { defaultCacheDirectory, fileCacheStore, nodeTransport } from "@job-radar/core/node";
import { resolvePosting } from "@job-radar/sources";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Replaces the default Node transport, so tests run without a network. */
  transport?: Transport;
  /** Replaces the file cache. */
  cache?: CacheStore;
  /** The environment variables the CLI reads (`JOB_RADAR_CACHE_DIR`, `XDG_CACHE_HOME`, …); defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
}

const USAGE = `usage: job-radar [--cache-dir <directory>] <posting-url>
  The cache directory defaults to job-radar in the user's cache directory (XDG_CACHE_HOME on Linux);
  JOB_RADAR_CACHE_DIR overrides it, and --cache-dir overrides both.
`;

/** The positional arguments and the cache directory flag, or undefined when the arguments are wrong. */
function parseCliArguments(args: readonly string[]): { positionals: string[]; cacheDir: string | undefined } | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      options: { "cache-dir": { type: "string" } },
      allowPositionals: true,
    });
    return { positionals, cacheDir: values["cache-dir"] };
  } catch {
    return undefined;
  }
}

/** Runs the CLI and returns the exit code: 0 success, 1 fetch failed, 2 wrong usage. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCliArguments(args);
  const [url, ...extra] = parsed?.positionals ?? [];
  if (!parsed || !url || extra.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  try {
    const posting = await resolvePosting(url, {
      transport: io.transport ?? nodeTransport(),
      cache: { store: io.cache ?? fileCacheStore(parsed.cacheDir ? resolve(parsed.cacheDir) : defaultCacheDirectory({ env: io.env ?? process.env })) },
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
