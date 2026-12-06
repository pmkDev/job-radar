import { runSources, type SourcePlugin, type Transport } from "@job-radar/core";
import { envFilePath } from "@job-radar/core/node";
import { saveEnvValues } from "./env-file.js";
import { selectedPlugins } from "./snapshot.js";
import { setupValues, startSetup, stepSetup, type KeyOutcome, type KeyStep, type SetupState } from "./setup-flow.js";

/** The terminal as the setup uses it; tests replace it with scripted answers. */
export interface SetupTerminal {
  print: (text: string) => void;
  /** One line the user types. */
  ask: (question: string) => Promise<string>;
  /** One line the user types, not shown on screen. Used for keys. */
  askHidden: (question: string) => Promise<string>;
  /** Releases the input, so that the process can end. */
  close?: () => void;
}

export interface SetupIo {
  terminal: SetupTerminal;
  plugins: readonly SourcePlugin[];
  /** Tells which keys are already set. */
  env: Readonly<Record<string, string | undefined>>;
  directory: string;
  /** Sends the test request for a key. */
  transport: Transport;
}

/** Removes every occurrence of a secret from a message. */
function withoutSecret(message: string, secret: string): string {
  return message.split(secret).join("***");
}

/**
 * Sends one request that uses the key, through the runner, and says whether the source accepted it.
 * The other keys the plugin declares come from the environment. Messages never contain the key.
 */
async function testKey(io: SetupIo, key: KeyStep, value: string): Promise<{ result: "works" | "unverified" | "failed"; message?: string }> {
  const plugin = io.plugins.find(({ id }) => id === key.sourceId);
  if (!plugin) return { result: "unverified" };
  const credentials: Record<string, string> = {};
  for (const { id, envVar } of plugin.credentials) {
    const existing = io.env[envVar]?.trim();
    if (existing) credentials[id] = existing;
  }
  credentials[key.id] = value;
  const config = { searchTerms: ["engineer"], credentials, settings: { maxPages: 1 } };
  try {
    const { sources } = await runSources([plugin], { [plugin.id]: config }, io.transport, { roles: false, dedupe: false, maxPages: 1 });
    const status = sources[0];
    if (!status || status.state === "skipped") return { result: "unverified" };
    if (status.state === "error") return { result: "failed", message: withoutSecret(status.errors[0]?.message ?? "The source did not accept the request", value) };
    return { result: "works" };
  } catch (error) {
    return { result: "failed", message: withoutSecret(error instanceof Error ? error.message : "The test request failed", value) };
  }
}

function chosenSources(state: Extract<SetupState, { step: "sources" }>, io: SetupIo): void {
  const { print } = io.terminal;
  print("Sources (official ones are on; unofficial ones are off because they use an unofficial API that may change or stop working):");
  state.sources.forEach(({ label, official, selected }, index) => {
    print(`  ${index + 1}. [${selected ? "x" : " "}] ${label}${official ? "" : " (unofficial)"}`);
  });
}

const OUTCOME_TEXT: Record<string, string> = {
  works: "saved, test request worked",
  unverified: "saved, could not be tested",
  failed: "saved, not confirmed by a test",
};

function outcomeLine({ label, sourceId, result, tested }: KeyOutcome): string {
  const text = result === "saved" ? (OUTCOME_TEXT[tested ?? "unverified"] ?? "saved") : result === "kept" ? "skipped, the saved key is kept" : "skipped";
  return `  ${label} (${sourceId}): ${text}`;
}

/** The sources `JOB_RADAR_SOURCES` already selects, so that running setup again keeps the choice; undefined when it is not set or invalid. */
function earlierChoice(io: SetupIo): ReadonlySet<string> | undefined {
  if (!io.env["JOB_RADAR_SOURCES"]?.trim()) return undefined;
  try {
    return new Set(selectedPlugins(io.env, io.plugins).map(({ id }) => id));
  } catch {
    return undefined;
  }
}

/** Runs the guided setup and returns the exit code. Writes the keys to the environment file; prints no key. */
export async function runSetup(io: SetupIo): Promise<number> {
  const { terminal } = io;
  const present = new Set(io.plugins.flatMap(({ credentials }) => credentials.map(({ envVar }) => envVar)).filter((name) => io.env[name]?.trim()));
  let state = startSetup(io.plugins, present, earlierChoice(io));
  terminal.print("job-radar setup. Keys are stored in a local environment file that only you can read.\n");

  while (state.step !== "summary") {
    if (state.step === "sources") {
      chosenSources(state, io);
      if (state.message) io.terminal.print(state.message);
      const answer = (await terminal.ask("Number to switch a source on or off, Enter to continue: ")).trim();
      const source = state.sources[Number(answer) - 1];
      state = stepSetup(state, answer === "" ? { type: "confirm-sources" } : source ? { type: "toggle", id: source.id } : { type: "toggle", id: "" });
      continue;
    }
    const { credential } = state;
    if (state.phase === "input") {
      terminal.print(`\n${credential.sourceLabel}: ${credential.label}${credential.required ? "" : " (optional)"}`);
      terminal.print(`  ${credential.hint}`);
      terminal.print(`  How to get it: ${credential.howToGetUrl}`);
      const skip = credential.alreadySet ? "Enter keeps the saved key" : "Enter to skip";
      const value = await terminal.askHidden(`  ${credential.label} (${skip}): `);
      state = stepSetup(state, { type: "key", value });
    } else if (state.phase === "testing") {
      const { result, message } = await testKey(io, credential, state.value ?? "");
      terminal.print(result === "works" ? `  ${credential.label}: works.` : result === "unverified" ? `  ${credential.label}: could not be tested.` : `  ${credential.label}: the test failed (${message ?? "no reason given"}).`);
      state = stepSetup(state, { type: "test-result", result, ...(message === undefined ? {} : { message }) });
    } else {
      const choice = (await terminal.ask("  [r]etry, [k]eep the key anyway, [s]kip: ")).trim().toLowerCase();
      state = stepSetup(state, { type: choice.startsWith("k") ? "keep" : choice.startsWith("s") ? "skip" : "retry" });
    }
  }

  const file = envFilePath(io.env, io.directory);
  await saveEnvValues(file, setupValues(state));
  terminal.print("\nSummary");
  for (const outcome of state.outcomes) terminal.print(outcomeLine(outcome));
  terminal.print(`Sources: ${state.selected.join(", ") || "none"}`);
  terminal.print(`Wrote ${file} (readable by you only). Run \`job-radar status\` to check.`);
  return 0;
}
