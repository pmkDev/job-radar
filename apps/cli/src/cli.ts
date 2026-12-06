import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { JobRadarError, type CacheStore, type SourcePlugin, type Transport } from "@job-radar/core";
import { defaultCacheDirectory, envFilePath, fileCacheStore, loadEnvFile, nodeTransport } from "@job-radar/core/node";
import { defaultPlugins, resolvePosting } from "@job-radar/sources";
import { runFind } from "./find.js";
import { runSetup, type SetupTerminal } from "./setup.js";
import { DEFAULT_DATA_DIRECTORY, runSnapshot, selectedPlugins } from "./snapshot.js";
import { runStatus } from "./status.js";
import { nodeTerminal } from "./terminal.js";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Replaces the default Node transport, so tests run without a network. */
  transport?: Transport;
  /** Replaces the plugins `snapshot` runs; defaults to the ones of `@job-radar/sources`. */
  plugins?: readonly SourcePlugin[];
  /** Replaces the file cache. */
  cache?: CacheStore;
  /** The environment variables the CLI reads (`JOB_RADAR_CACHE_DIR`, `XDG_CACHE_HOME`, `JOB_RADAR_*` for `snapshot`, …); defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the local data directory `.job-radar` (company list and snapshot) in the working directory. */
  directory?: string;
  /** Replaces the terminal `setup` talks to. */
  terminal?: SetupTerminal;
  /** Replaces the clock, in milliseconds. */
  now?: () => number;
}

const USAGE = `usage: job-radar [--cache-dir <directory>] <posting-url>
       job-radar [--cache-dir <directory>] snapshot
       job-radar setup
       job-radar status
       job-radar find <company name, slug or board URL>
  The cache directory defaults to job-radar in the user's cache directory (XDG_CACHE_HOME on Linux);
  JOB_RADAR_CACHE_DIR overrides it, and --cache-dir overrides both.
  setup asks which sources to use and for their keys, and writes the keys to .job-radar/.env (JOB_RADAR_ENV_FILE
  names another file), which every job-radar command reads. status shows sources, keys (set or not) and data age.
  find asks the board systems among the active sources (JOB_RADAR_SOURCES) whether they have jobs for the company and prints the system, slug and job count.
`;

/** The positional arguments and the cache directory flag, or undefined when the arguments are wrong. */
function parseCliArguments(args: readonly string[]): { positionals: string[]; cacheDir: string | undefined } | undefined {
  try {
    // Everything after `find` is the query, so a name that starts with `-` is no option.
    const { tokens } = parseArgs({ args: [...args], options: { "cache-dir": { type: "string" } }, allowPositionals: true, strict: false, tokens: true });
    const findToken = tokens.find((token) => token.kind === "positional");
    if (findToken?.value === "find") {
      const before = parseArgs({ args: args.slice(0, findToken.index), options: { "cache-dir": { type: "string" } }, allowPositionals: false });
      const rest = args.slice(findToken.index + 1);
      return { positionals: ["find", ...(rest[0] === "--" ? rest.slice(1) : rest)], cacheDir: before.values["cache-dir"] };
    }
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

/** The exit code for a failure: 2 for a configuration or an option the user has to fix, 1 otherwise. */
function failureCode(error: JobRadarError): number {
  return error.code === "INVALID_CONFIG" || error.code === "INVALID_OPTION" ? 2 : 1;
}

/** Runs the CLI and returns the exit code: 0 success, 1 fetch failed, 2 wrong usage or invalid configuration. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCliArguments(args);
  const [first, ...extra] = parsed?.positionals ?? [];
  // `find` takes a company name of several words; every other command takes one argument.
  if (!parsed || !first || (first === "find" ? extra.length === 0 : extra.length > 0)) {
    io.stderr(USAGE);
    return 2;
  }
  try {
    const env = io.env ?? process.env;
    const cacheDirectory = parsed.cacheDir ? resolve(parsed.cacheDir) : defaultCacheDirectory({ env });
    const cache = io.cache ?? fileCacheStore(cacheDirectory);
    const directory = io.directory ?? DEFAULT_DATA_DIRECTORY;
    if (first === "setup") {
      const terminal = io.terminal ?? nodeTerminal();
      try {
        return await runSetup({ terminal, plugins: io.plugins ?? defaultPlugins, env, directory, transport: io.transport ?? nodeTransport() });
      } finally {
        terminal.close?.();
      }
    }
    if (first === "status") {
      return await runStatus({ stdout: io.stdout, env, directory, plugins: io.plugins ?? defaultPlugins, cacheDirectory, now: io.now ?? Date.now });
    }
    if (first === "find") {
      return await runFind(extra.join(" "), { stdout: io.stdout, stderr: io.stderr, plugins: selectedPlugins(env, io.plugins ?? defaultPlugins), transport: io.transport ?? nodeTransport() });
    }
    if (first === "snapshot") {
      return await runSnapshot({
        stdout: io.stdout,
        env,
        directory,
        ...(io.plugins ? { plugins: io.plugins } : {}),
        transport: io.transport ?? nodeTransport(),
        cache,
        now: io.now ?? Date.now,
      });
    }
    const posting = await resolvePosting(first, { transport: io.transport ?? nodeTransport(), cache: { store: cache } });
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
  // Keys saved by `setup` reach every command as environment variables; variables that are already set win.
  try {
    loadEnvFile(envFilePath(process.env, DEFAULT_DATA_DIRECTORY));
  } catch (error) {
    if (!(error instanceof JobRadarError)) throw error;
    process.stderr.write(`${error.code}: ${error.message}\n`);
    process.exit(failureCode(error));
  }
  process.exitCode = await runCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
