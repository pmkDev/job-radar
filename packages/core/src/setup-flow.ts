import { applyAiPreset, type AiAvailability, type AiPresetId, type AiPresetResult } from "./ai-tasks.js";
import type { AiCapabilities } from "./ai-provider.js";
import type { CredentialSpec, SourcePlugin } from "./plugin.js";

/**
 * The guided setup as a state machine, independent of the terminal: choose sources, one step per
 * credential of the chosen sources, an optional step for the AI providers, a summary. The terminal driver turns user input into events and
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

/** The providers the AI providers step offers. The browser embedding model is not one: it needs no setup. */
export type AiSetupProviderId = "anthropic" | "gemini" | "ollama";

/** What the driver tells the AI providers step about a provider it can offer. */
export interface AiSetupProviderSpec {
  id: AiSetupProviderId;
  label: string;
  /** What the provider's adapter declares; the preset switches off what it cannot do. */
  capabilities: AiCapabilities;
  /** A key is needed to use the provider (a local Ollama needs none). */
  needsKey: boolean;
  /** A key is already set, so skipping keeps it. */
  alreadySet: boolean;
}

export interface AiSetupProvider extends AiSetupProviderSpec {
  selected: boolean;
}

/** How one chosen provider ended: `none-needed` for a provider without a key. */
export interface AiProviderOutcome {
  id: AiSetupProviderId;
  label: string;
  key: "saved" | "kept" | "skipped" | "none-needed";
  /** How the test of a saved key went; `failed` for a key the user kept although its test failed. */
  tested?: TestOutcome | "failed";
}

/** What the AI providers step decided; absent from the summary when the step was skipped. */
export interface AiSetupOutcome {
  preset: AiPresetId;
  /** The task settings the preset gives, with the tasks it switched off and why. */
  result: AiPresetResult;
  providers: readonly AiProviderOutcome[];
  /** Keys entered by provider; secret. */
  keys: Readonly<Partial<Record<AiSetupProviderId, string>>>;
  /** The user chose to keep their own task settings: the preset is not applied, the providers and keys are. */
  keepTasks?: true;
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
  /** The providers the AI step offers; without them there is no AI step (the terminal never has them). */
  aiProviders?: readonly AiSetupProviderSpec[];
  /** What the AI step decided, once it ran and was not skipped. */
  ai?: AiSetupOutcome;
}

/**
 * The optional AI providers step. `choose`: tick the providers; then per provider that needs a key `key`, `testing`, `failed`
 * as for a source key; `preset`: the preset's result, which the user can swap for another preset before accepting it.
 */
interface AiStepState {
  step: "ai";
  phase: "choose" | "key" | "testing" | "failed" | "preset";
  providers: readonly AiSetupProvider[];
  /** The provider whose key is asked for, in the phases `key`, `testing` and `failed`. */
  current?: AiSetupProvider;
  /** The key being tested; secret. */
  value?: string;
  /** Why the step cannot go on, in the phase `choose`: no provider ticked, or none of the ticked ones has a key. */
  problem?: "none-chosen" | "no-key";
  /** Why the test failed, in the phase `failed`. */
  message?: string;
  queue: readonly AiSetupProvider[];
  outcomes: readonly AiProviderOutcome[];
  /** Keys entered so far; secret. */
  keys: Readonly<Partial<Record<AiSetupProviderId, string>>>;
  preset?: AiPresetId;
  result?: AiPresetResult;
  progress: Progress;
}

export type SetupState =
  | {
      step: "sources";
      sources: readonly SetupSource[];
      present: ReadonlySet<string>;
      plugins: readonly SourcePlugin[];
      aiProviders?: readonly AiSetupProviderSpec[];
      message?: string;
    }
  | KeyStepState
  | AiStepState
  | { step: "summary"; outcomes: readonly KeyOutcome[]; selected: readonly string[]; entered: Readonly<Record<string, string>>; ai?: AiSetupOutcome };

export type SetupEvent =
  | { type: "toggle"; id: string }
  | { type: "confirm-sources" }
  /** The key the user typed; blank means skip. */
  | { type: "key"; value: string }
  | { type: "test-result"; result: TestOutcome | "failed"; message?: string }
  | { type: "retry" }
  | { type: "keep" }
  | { type: "skip" }
  /** In the AI step: go on with the ticked providers (`toggle` ticks one). */
  | { type: "confirm-providers" }
  /** In the AI step, at the choice of providers: leave it without any change. */
  | { type: "skip-ai" }
  | { type: "choose-preset"; preset: AiPresetId }
  /** In the AI step: accept the preset shown; with `keepTasks` only the providers and keys, not the task settings. */
  | { type: "confirm-preset"; keepTasks?: boolean };

/**
 * The first state. The sources in `chosen` (an earlier choice) are on; without it the official ones
 * are on and the unofficial ones off. `present` names the variables that already have a value. With `aiProviders`
 * the flow gains the AI providers step before the summary; without them (the terminal) it does not.
 */
export function startSetup(
  plugins: readonly SourcePlugin[],
  present: ReadonlySet<string>,
  chosen?: ReadonlySet<string>,
  aiProviders?: readonly AiSetupProviderSpec[],
): SetupState {
  return {
    step: "sources",
    plugins,
    present,
    ...(aiProviders ? { aiProviders } : {}),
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

function summary({ selected, outcomes, entered, ai }: Progress): SetupState {
  return { step: "summary", selected, outcomes, entered, ...(ai ? { ai } : {}) };
}

/** The AI providers step when the flow has one and it has not run, else the summary. */
function afterKeys(progress: Progress): SetupState {
  if (!progress.aiProviders) return summary(progress);
  const providers = progress.aiProviders.map((provider) => ({ ...provider, selected: provider.alreadySet }));
  return { step: "ai", phase: "choose", providers, queue: [], outcomes: [], keys: {}, progress };
}

/** The next key step, or what follows the source keys when no step is left. */
function next(queue: readonly KeyStep[], progress: Progress): SetupState {
  const [first, ...rest] = queue;
  return first ? { step: "key", credential: first, phase: "input", queue: rest, progress } : afterKeys(progress);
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


/** The preset a set of ready providers starts with: the provider's own for one, "several" for more. */
function defaultPreset(ready: readonly AiProviderOutcome[]): AiPresetId {
  const [only, ...others] = ready;
  return only && others.length === 0 ? `${only.id}-only` : "several";
}

function presetPhase(state: AiStepState, preset: AiPresetId, ready: readonly AiSetupProvider[]): AiStepState {
  const available: AiAvailability = Object.fromEntries(ready.map(({ id, capabilities }) => [id, capabilities]));
  return { ...state, phase: "preset", preset, result: applyAiPreset(preset, available) };
}

/** Moves to the next provider that needs a key; when none is left, to the preset, or back to the choice when no provider can be used. */
function aiAdvance(state: AiStepState, queue: readonly AiSetupProvider[], outcomes: readonly AiProviderOutcome[], keys: AiStepState["keys"]): AiStepState {
  const [first, ...rest] = queue;
  if (first?.needsKey) return { ...state, phase: "key", current: first, queue: rest, outcomes, keys };
  if (first) return aiAdvance(state, rest, [...outcomes, { id: first.id, label: first.label, key: "none-needed" }], keys);
  const { current: _done, value: _secret, message: _message, ...settled0 } = state;
  const readyIds = outcomes.filter(({ key }) => key !== "skipped").map(({ id }) => id);
  const ready = state.providers.filter(({ id }) => readyIds.includes(id));
  const settled = { ...settled0, outcomes, keys };
  if (ready.length === 0) return { ...settled, phase: "choose", outcomes: [], keys: {}, problem: "no-key" };
  return presetPhase(settled, defaultPreset(outcomes.filter(({ key }) => key !== "skipped")), ready);
}

function aiKeyFinished(state: AiStepState, key: AiProviderOutcome["key"], tested?: AiProviderOutcome["tested"], value?: string): AiStepState {
  const { current } = state;
  if (!current) return state;
  const outcome: AiProviderOutcome = { id: current.id, label: current.label, key, ...(tested ? { tested } : {}) };
  const { value: _secret, message: _message, ...rest } = state;
  return aiAdvance(rest, state.queue, [...state.outcomes, outcome], value === undefined ? state.keys : { ...state.keys, [current.id]: value });
}

function aiKeySkipped(state: AiStepState): AiStepState {
  return aiKeyFinished(state, state.current?.alreadySet ? "kept" : "skipped");
}

function stepAiKey(state: AiStepState, event: SetupEvent): AiStepState {
  if (state.phase === "key" && event.type === "key") {
    const value = event.value.trim();
    return value === "" ? aiKeySkipped(state) : { ...state, phase: "testing", value };
  }
  if (state.phase === "testing" && event.type === "test-result") {
    if (event.result === "failed") return { ...state, phase: "failed", message: event.message ?? "The test request failed" };
    return aiKeyFinished(state, "saved", event.result, state.value);
  }
  if (state.phase === "failed") {
    if (event.type === "retry") {
      const { value: _secret, message: _message, ...rest } = state;
      return { ...rest, phase: "key" };
    }
    if (event.type === "keep") return aiKeyFinished(state, "saved", "failed", state.value);
    if (event.type === "skip") return aiKeySkipped(state);
  }
  return state;
}

function aiOutcome(state: AiStepState, keepTasks: boolean): AiSetupOutcome | undefined {
  const { preset, result } = state;
  return preset && result ? { preset, result, providers: state.outcomes, keys: state.keys, ...(keepTasks ? { keepTasks: true as const } : {}) } : undefined;
}

function stepAi(state: AiStepState, event: SetupEvent): SetupState {
  // Only before any key is entered: once keys are entered, leaving would drop them, so the preset phase has no skip.
  if (event.type === "skip-ai" && state.phase === "choose") return summary(state.progress);
  if (state.phase === "choose") {
    if (event.type === "toggle") {
      const { problem: _cleared, ...rest } = state;
      return { ...rest, providers: state.providers.map((provider) => (provider.id === event.id ? { ...provider, selected: !provider.selected } : provider)) };
    }
    if (event.type !== "confirm-providers") return state;
    const queue = state.providers.filter(({ selected }) => selected);
    if (queue.length === 0) return { ...state, problem: "none-chosen" };
    return aiAdvance(state, queue, [], {});
  }
  if (state.phase === "preset") {
    if (event.type === "choose-preset") {
      const ready = state.providers.filter(({ id }) => state.outcomes.some((outcome) => outcome.id === id && outcome.key !== "skipped"));
      return presetPhase(state, event.preset, ready);
    }
    if (event.type === "confirm-preset") {
      const ai = aiOutcome(state, event.keepTasks === true);
      return summary(ai ? { ...state.progress, ai } : state.progress);
    }
    return state;
  }
  return stepAiKey(state, event);
}

/** The next state for an event; an event that does not fit the current step leaves the state as it is. */
export function stepSetup(state: SetupState, event: SetupEvent): SetupState {
  if (state.step === "key") return stepKey(state, event);
  if (state.step === "ai") return stepAi(state, event);
  if (state.step !== "sources") return state;
  if (event.type === "toggle") {
    const { message: _cleared, ...rest } = state;
    return { ...rest, sources: state.sources.map((source) => (source.id === event.id ? { ...source, selected: !source.selected } : source)) };
  }
  if (event.type !== "confirm-sources") return state;
  const selected = state.sources.filter(({ selected: on }) => on).map(({ id }) => id);
  if (selected.length === 0) return { ...state, message: "Choose at least one source." };
  return next(keySteps(state.plugins, selected, state.present), { selected, outcomes: [], entered: {}, ...(state.aiProviders ? { aiProviders: state.aiProviders } : {}) });
}

/**
 * What the setup writes to the environment file: the entered keys, and the chosen sources as
 * `JOB_RADAR_SOURCES`. Skipped keys are not part of it, so existing values stay.
 */
export function setupValues(state: Extract<SetupState, { step: "summary" }>): Record<string, string> {
  return { ...state.entered, JOB_RADAR_SOURCES: state.selected.join(",") };
}
