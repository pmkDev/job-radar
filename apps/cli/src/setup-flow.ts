import type { CredentialSpec, SourcePlugin } from "@job-radar/core";

/**
 * The guided setup as a state machine, independent of the terminal: choose sources, one step per
 * credential of the chosen sources, a summary. The terminal driver turns user input into events and
 * performs the test request a state asks for. A state holds the keys entered so far; never print it.
 */

export interface SetupSource {
  id: string;
  label: string;
  official: boolean;
  selected: boolean;
}

export interface KeyStep extends CredentialSpec {
  sourceId: string;
  sourceLabel: string;
  /** The variable already has a value, so skipping keeps it. */
  alreadySet: boolean;
}

export type TestOutcome = "works" | "unverified";

export interface KeyOutcome {
  sourceId: string;
  envVar: string;
  label: string;
  /** `saved`: a new value is written; `kept`: skipped, the existing value stays; `skipped`: no value. */
  result: "saved" | "kept" | "skipped";
  /** How the test of a saved key went; `failed` for a key the user kept although its test failed. */
  tested?: TestOutcome | "failed";
}

interface KeyStepState {
  step: "key";
  credential: KeyStep;
  /** `input`: waiting for the key; `testing`: waiting for the result of the test request; `failed`: the test failed, waiting for retry, keep or skip. */
  phase: "input" | "testing" | "failed";
  /** The key being tested; secret. */
  value?: string;
  /** Why the test failed; set in phase `failed`. */
  message?: string;
  queue: readonly KeyStep[];
  progress: Progress;
}

interface Progress {
  selected: readonly string[];
  outcomes: readonly KeyOutcome[];
  /** Keys to write by variable name; secret. */
  entered: Readonly<Record<string, string>>;
}

export type SetupState =
  | { step: "sources"; sources: readonly SetupSource[]; present: ReadonlySet<string>; plugins: readonly SourcePlugin[]; message?: string }
  | KeyStepState
  | { step: "summary"; outcomes: readonly KeyOutcome[]; selected: readonly string[]; entered: Readonly<Record<string, string>> };

export type SetupEvent =
  | { type: "toggle"; id: string }
  | { type: "confirm-sources" }
  /** The key the user typed; blank means skip. */
  | { type: "key"; value: string }
  | { type: "test-result"; result: TestOutcome | "failed"; message?: string }
  | { type: "retry" }
  | { type: "keep" }
  | { type: "skip" };

/**
 * The first state. The sources in `chosen` (an earlier choice) are on; without it the official ones
 * are on and the unofficial ones off. `present` names the variables that already have a value.
 */
export function startSetup(plugins: readonly SourcePlugin[], present: ReadonlySet<string>, chosen?: ReadonlySet<string>): SetupState {
  return {
    step: "sources",
    plugins,
    present,
    sources: plugins.map(({ id, label, official }) => ({ id, label, official, selected: chosen ? chosen.has(id) : official })),
  };
}

function keySteps(plugins: readonly SourcePlugin[], selected: readonly string[], present: ReadonlySet<string>): KeyStep[] {
  return plugins
    .filter(({ id }) => selected.includes(id))
    .flatMap((plugin) =>
      plugin.credentials.map((credential) => ({ ...credential, sourceId: plugin.id, sourceLabel: plugin.label, alreadySet: present.has(credential.envVar) })),
    );
}

function summary({ selected, outcomes, entered }: Progress): SetupState {
  return { step: "summary", selected, outcomes, entered };
}

/** The next key step, or the summary when no step is left. */
function next(queue: readonly KeyStep[], progress: Progress): SetupState {
  const [first, ...rest] = queue;
  return first ? { step: "key", credential: first, phase: "input", queue: rest, progress } : summary(progress);
}

function finished(state: KeyStepState, outcome: Omit<KeyOutcome, "sourceId" | "envVar" | "label">, value?: string): SetupState {
  const { credential, queue, progress } = state;
  const record: KeyOutcome = { sourceId: credential.sourceId, envVar: credential.envVar, label: credential.label, ...outcome };
  return next(queue, {
    ...progress,
    outcomes: [...progress.outcomes, record],
    entered: value === undefined ? progress.entered : { ...progress.entered, [credential.envVar]: value },
  });
}

function skipped(state: KeyStepState): SetupState {
  return finished(state, { result: state.credential.alreadySet ? "kept" : "skipped" });
}

function stepKey(state: KeyStepState, event: SetupEvent): SetupState {
  if (state.phase === "input" && event.type === "key") {
    const value = event.value.trim();
    return value === "" ? skipped(state) : { ...state, phase: "testing", value };
  }
  if (state.phase === "testing" && event.type === "test-result") {
    if (event.result === "failed") return { ...state, phase: "failed", message: event.message ?? "The test request failed" };
    return finished(state, { result: "saved", tested: event.result }, state.value);
  }
  if (state.phase === "failed") {
    if (event.type === "retry") return { step: "key", credential: state.credential, phase: "input", queue: state.queue, progress: state.progress };
    if (event.type === "keep") return finished(state, { result: "saved", tested: "failed" }, state.value);
    if (event.type === "skip") return skipped(state);
  }
  return state;
}

/** The next state for an event; an event that does not fit the current step leaves the state as it is. */
export function stepSetup(state: SetupState, event: SetupEvent): SetupState {
  if (state.step === "key") return stepKey(state, event);
  if (state.step !== "sources") return state;
  if (event.type === "toggle") {
    const { message: _cleared, ...rest } = state;
    return { ...rest, sources: state.sources.map((source) => (source.id === event.id ? { ...source, selected: !source.selected } : source)) };
  }
  if (event.type !== "confirm-sources") return state;
  const selected = state.sources.filter(({ selected: on }) => on).map(({ id }) => id);
  if (selected.length === 0) return { ...state, message: "Choose at least one source." };
  return next(keySteps(state.plugins, selected, state.present), { selected, outcomes: [], entered: {} });
}

/**
 * What the setup writes to the environment file: the entered keys, and the chosen sources as
 * `JOB_RADAR_SOURCES`. Skipped keys are not part of it, so existing values stay.
 */
export function setupValues(state: Extract<SetupState, { step: "summary" }>): Record<string, string> {
  return { ...state.entered, JOB_RADAR_SOURCES: state.selected.join(",") };
}
