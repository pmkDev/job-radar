// Guards the pinned model ids of the task registry: a pin may change only together with the committed eval
// results, or when the PR description says "manual merge: <reason>". Needs no network and prints no secret.
//
//   npm run pin:guard -- pins > pins.json            prints the pins of the checked-out tree as JSON
//   npm run pin:guard -- check --base-pins base.json --changed-paths paths.txt --description body.md
//
// CI runs `pins` on the base checkout and on the PR head, writes `git diff --name-only <base>...HEAD` to a file
// and the PR body to another, then runs `check` on the head. Exit code 1 means the change is not allowed.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { AI_PROVIDER_IDS, AI_TASK_IDS, defaultAiTaskSettings, suggestedAiModel } from "@job-radar/core";

/** Pinned model ids by key: the task for its default, "task@provider" for the model a preset gives that provider. */
export type ModelPins = Readonly<Record<string, string>>;

export interface PinGuardInput {
  basePins: ModelPins;
  headPins: ModelPins;
  /** Repository-relative paths changed in the PR. */
  changedPaths: readonly string[];
  /** The PR description. */
  description: string;
}

export interface PinGuardResult {
  passed: boolean;
  message: string;
}

/** The committed eval results: baselines and the results table. */
const EVAL_RESULT_PATHS = [/^apps\/eval\/baselines\//, /^apps\/eval\/RESULTS\.md$/];
const MANUAL_MERGE = /^[ \t]*manual merge:[ \t]*\S/im;

function describePin(key: string, base: string | undefined, head: string): string {
  return base === undefined ? `${key}: new pin "${head}"` : `${key}: "${base}" -> "${head}"`;
}

/** Decides whether the pins of the PR head may differ from the pins of the base. Pure. */
export function checkPinChange(input: PinGuardInput): PinGuardResult {
  const changed = Object.entries(input.headPins)
    .filter(([key, model]) => input.basePins[key] !== model)
    .map(([key, model]) => describePin(key, input.basePins[key], model));
  if (changed.length === 0) return { passed: true, message: "pin guard: no pinned model changed" };

  if (input.changedPaths.some((path) => EVAL_RESULT_PATHS.some((pattern) => pattern.test(path)))) {
    return { passed: true, message: `pin guard: ${changed.length} pinned model(s) changed, eval results changed too` };
  }
  if (MANUAL_MERGE.test(input.description)) {
    return { passed: true, message: `pin guard: ${changed.length} pinned model(s) changed, marked manual merge` };
  }
  return {
    passed: false,
    message: [
      "pin guard: a pinned model changed without updated eval results.",
      ...changed.map((line) => `  ${line}`),
      "Commit new results (apps/eval/baselines/ or apps/eval/RESULTS.md) in this PR, or add the line \"manual merge: <reason>\" to the PR description.",
    ].join("\n"),
  };
}

/** The pins of the registry as its public exports report them. */
export function currentPins(): ModelPins {
  const pins: Record<string, string> = {};
  const defaults = defaultAiTaskSettings();
  for (const task of AI_TASK_IDS) {
    pins[task] = defaults[task].model;
    for (const provider of AI_PROVIDER_IDS) {
      const model = suggestedAiModel(task, provider);
      if (model !== undefined) pins[`${task}@${provider}`] = model;
    }
  }
  return pins;
}

function parsePins(text: string): ModelPins {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("pins file is not a JSON object");
  const pins: Record<string, string> = {};
  for (const [key, model] of Object.entries(value)) {
    if (typeof model !== "string") throw new Error(`pin "${key}" is not a string`);
    pins[key] = model;
  }
  return pins;
}

function option(args: readonly string[], name: string): string {
  const index = args.indexOf(name);
  const value = index === -1 ? undefined : args[index + 1];
  if (value === undefined) throw new Error(`missing ${name}`);
  return value;
}

function main(args: readonly string[]): number {
  if (args[0] === "pins") {
    process.stdout.write(`${JSON.stringify(currentPins(), null, 2)}\n`);
    return 0;
  }
  if (args[0] !== "check") {
    process.stderr.write("usage: pin-guard pins | check --base-pins <file> --changed-paths <file> --description <file>\n");
    return 2;
  }
  try {
    const result = checkPinChange({
      basePins: parsePins(readFileSync(option(args, "--base-pins"), "utf8")),
      headPins: currentPins(),
      changedPaths: readFileSync(option(args, "--changed-paths"), "utf8").split("\n").map((line) => line.trim()).filter(Boolean),
      description: readFileSync(option(args, "--description"), "utf8"),
    });
    (result.passed ? process.stdout : process.stderr).write(`${result.message}\n`);
    return result.passed ? 0 : 1;
  } catch (error) {
    process.stderr.write(`pin guard: ${error instanceof Error ? error.message : "failed"}\n`);
    return 2;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
