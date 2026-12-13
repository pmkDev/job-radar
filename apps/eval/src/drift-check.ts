// The weekly drift check of the `evals` workflow: compares a run record with the committed baseline and, with deviations,
// writes the text of a GitHub issue; `publish` opens that issue or updates the open one. No secret is read except the
// repository token in GH_TOKEN for `publish`, and nothing of it is printed.
//
//   npm run drift -- compare --record <run record> [--baseline <file>] [--thresholds <file>] --run-url <https url> [--issue-file <file>]
//   npm run drift -- publish --issue-file <file> --repo <owner/name> [--dry-run]
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { JobRadarError } from "@job-radar/core";
import { compareToBaseline, formatComparison, parseBaselineText, parseDeviationThresholdsText } from "./baseline.js";
import { buildDriftIssue, type DriftIssue } from "./drift-issue.js";
import { publishDriftIssue } from "./drift-publish.js";
import { parseDriftRunText } from "./drift-run.js";

const BASELINE_FOLDER = fileURLToPath(new URL("../baselines/", import.meta.url));

const USAGE = `usage: drift-check compare --record <run record> --run-url <https url> [--baseline <file>] [--thresholds <file>] [--issue-file <file>]
       drift-check publish --issue-file <file> --repo <owner/name> [--dry-run]
  compare reads a run record of the matching task, finds the baseline of its stage (apps/eval/baselines/<stage>-golden.json, thresholds beside it as <stage>-golden.thresholds.json) and prints the comparison.
  With deviations it exits with 1 and, with --issue-file, writes the issue (title and body) there. Without a baseline for the stage, or for a run that is not comparable, it prints that and exits with 0: that is no drift.
  publish opens the issue of the file, or updates the open drift issue; the token is read from GH_TOKEN. --dry-run prints what it would do and calls nothing.`;

export interface DriftIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
}

function readText(file: string, what: string): string {
  try {
    return readFileSync(resolve(file), "utf8");
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the ${what} at ${file}`, { cause: error });
  }
}

function compare(values: { record?: string | undefined; baseline?: string | undefined; thresholds?: string | undefined; "run-url"?: string | undefined; "issue-file"?: string | undefined }, io: DriftIo): number {
  if (values.record === undefined) throw new JobRadarError("INVALID_OPTION", "compare needs --record <run record>");
  const record = parseDriftRunText(readText(values.record, "run record"));
  const baselineFile = values.baseline ?? resolve(BASELINE_FOLDER, `${record.stage}-golden.json`);
  if (!existsSync(baselineFile)) {
    io.stdout(`No baseline for the stage ${record.stage} (${baselineFile}): nothing to compare. Write one with --update-baseline in a pull request.\n`);
    return 0;
  }
  const thresholdsFile = values.thresholds ?? baselineFile.replace(/\.json$/, ".thresholds.json");
  const baseline = parseBaselineText(readText(baselineFile, "baseline"));
  const comparison = compareToBaseline(record, baseline, parseDeviationThresholdsText(readText(thresholdsFile, "deviation thresholds")));
  io.stdout(`${formatComparison(comparison).join("\n")}\n`);
  if (!comparison.comparable) return 0;
  if (comparison.deviations.length === 0) return 0;
  if (values["issue-file"] !== undefined) {
    const issue = buildDriftIssue(comparison, record, baseline, { runUrl: values["run-url"] ?? "" });
    if (issue === undefined) throw new JobRadarError("INVALID_OPTION", "No issue to write");
    writeFileSync(resolve(values["issue-file"]), `${JSON.stringify(issue, null, 2)}\n`);
    io.stdout(`Issue text: ${resolve(values["issue-file"])}\n`);
  }
  return 1;
}

function issueOf(file: string): DriftIssue {
  let value: unknown;
  try {
    value = JSON.parse(readText(file, "issue file"));
  } catch (error) {
    if (error instanceof JobRadarError) throw error;
    throw new JobRadarError("INVALID_CONFIG", "The issue file is not valid JSON");
  }
  const fields = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  if (typeof fields["title"] !== "string" || typeof fields["body"] !== "string") throw new JobRadarError("INVALID_CONFIG", "The issue file needs a title and a body");
  return { title: fields["title"], body: fields["body"] };
}

async function publish(values: { "issue-file"?: string | undefined; repo?: string | undefined; "dry-run"?: boolean | undefined }, io: DriftIo): Promise<number> {
  if (values["issue-file"] === undefined || values.repo === undefined) throw new JobRadarError("INVALID_OPTION", "publish needs --issue-file and --repo");
  const issue = issueOf(values["issue-file"]);
  const dryRun = values["dry-run"] === true;
  const outcome = await publishDriftIssue(issue, { repo: values.repo, dryRun, token: (io.env ?? process.env)["GH_TOKEN"], ...(io.fetchFn === undefined ? {} : { fetchFn: io.fetchFn }) });
  if (outcome.action === "would-open-or-update") io.stdout(`Dry run: would open or update the drift issue in ${values.repo}:\n\n# ${issue.title}\n\n${issue.body}\n`);
  else io.stdout(`${outcome.action === "opened" ? "Opened" : "Updated"} the drift issue #${outcome.number}.\n`);
  return 0;
}

/** Runs the drift check and returns the exit code: 0 clean or nothing to compare, 1 drift, 2 a wrong call or an unreadable file. */
export async function runDriftCheck(args: readonly string[], io: DriftIo): Promise<number> {
  try {
    const [command, ...rest] = args;
    const { values } = parseArgs({
      args: rest,
      options: { record: { type: "string" }, baseline: { type: "string" }, thresholds: { type: "string" }, "run-url": { type: "string" }, "issue-file": { type: "string" }, repo: { type: "string" }, "dry-run": { type: "boolean" } },
      strict: true,
    });
    if (command === "compare") return compare(values, io);
    if (command === "publish") return await publish(values, io);
    throw new JobRadarError("INVALID_OPTION", "Give compare or publish");
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n${error.code === "INVALID_OPTION" ? `${USAGE}\n` : ""}`);
      return error.code === "INVALID_OPTION" || error.code === "INVALID_CONFIG" ? 2 : 1;
    }
    if (error instanceof TypeError && "code" in error && typeof error.code === "string" && error.code.startsWith("ERR_PARSE_ARGS")) {
      io.stderr(`${error.message}\n${USAGE}\n`);
      return 2;
    }
    throw error;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  process.exitCode = await runDriftCheck(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
