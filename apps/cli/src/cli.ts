import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { JobRadarError } from "@job-radar/core";
import { resolvePosting } from "@job-radar/sources";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  fetch?: typeof fetch;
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
    const posting = await resolvePosting(url, io.fetch ? { fetch: io.fetch } : {});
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
