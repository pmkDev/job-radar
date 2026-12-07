import { startSetup, stepSetup, type SetupEvent, type SetupState, type SourcePlugin } from "@job-radar/core";
import { reaches, type Reach } from "./radar.js";

/**
 * The web setup assistant: the core's setup flow (choose sources, one step per key, summary) with one
 * extra step before the summary, the optional import of a company list. A state holds the keys entered so
 * far (secret); it is never rendered as a whole, serialized or logged.
 */
export interface AssistantState {
  flow: SetupState;
  /** `pending` until the user imported a list or skipped the step. */
  companies: "pending" | "imported" | "skipped";
  /** What the import added, once it ran. */
  imported?: { added: number; skipped: number };
}

export type AssistantEvent = SetupEvent | { type: "import-companies"; added: number; skipped: number } | { type: "skip-companies" };

export type AssistantStage = "sources" | "key" | "companies" | "summary";

/**
 * The plugins as the assistant asks for keys: a source the app's transport cannot call (no CORS in a browser) has no
 * key step, because a key for it would never be sent. The source stays in the list of choices.
 */
export function withoutUnreachableKeys(plugins: readonly SourcePlugin[], reach: Reach): SourcePlugin[] {
  return plugins.map((plugin) => (reaches(plugin, reach) ? plugin : { ...plugin, credentials: [] }));
}

/** The first state. `present` names the keys already stored; `chosen` is the user's earlier choice of sources. */
export function startAssistant(plugins: readonly SourcePlugin[], present: ReadonlySet<string>, chosen?: ReadonlySet<string>): AssistantState {
  return { flow: startSetup(plugins, present, chosen), companies: "pending" };
}

/** The step the assistant shows. */
export function stageOf({ flow, companies }: AssistantState): AssistantStage {
  if (flow.step !== "summary") return flow.step;
  return companies === "pending" ? "companies" : "summary";
}

/** The next state for an event; an event that does not fit the current step leaves the state as it is. */
export function stepAssistant(state: AssistantState, event: AssistantEvent): AssistantState {
  if (event.type === "import-companies" || event.type === "skip-companies") {
    if (stageOf(state) !== "companies") return state;
    return event.type === "skip-companies"
      ? { ...state, companies: "skipped" }
      : { ...state, companies: "imported", imported: { added: event.added, skipped: event.skipped } };
  }
  if (state.flow.step === "summary") return state;
  return { ...state, flow: stepSetup(state.flow, event) };
}

/** What the setup decided: the chosen source ids and the keys entered, by variable name. Only at the summary. */
export function assistantResult(state: AssistantState): { selected: readonly string[]; entered: Readonly<Record<string, string>> } | undefined {
  const { flow } = state;
  return flow.step === "summary" && state.companies !== "pending" ? { selected: flow.selected, entered: flow.entered } : undefined;
}
