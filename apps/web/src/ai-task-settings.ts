import { AI_PROVIDER_IDS, AI_TASK_IDS, AI_TASKS, BROWSER_CAPABILITIES, defaultAiTaskSettings, type AiAvailability, type AiCapabilities, type AiProviderId, type AiTaskId, type AiTaskSetting, type AiTaskSettings, suggestedAiModel, unpinnedModelProblem } from "@job-radar/core";
import { aiCapabilitiesOf, type AiKeyProvider } from "./ai-keys.js";
import type { KeyValueStore } from "./view-settings.js";

/** Where the AI task settings live in the browser: provider, model, on/off and cost limit per task. Holds no key. */
export const AI_TASKS_STORAGE_KEY = "job-radar.web.ai-tasks";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The highest cost limit a person can set; a bigger number is a typo, not a limit. */
export const MAX_COST_LIMIT_USD = 1_000_000;

/**
 * The cost limit of a text typed in the page: plain decimal digits (`0`, `2.5`, `.5`), from 0 to `MAX_COST_LIMIT_USD`.
 * `Number()` would also take `0x10`, `1e3`, `Infinity` and an empty text; those give undefined.
 */
export function parseCostLimit(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return undefined;
  const limit = Number(trimmed);
  return Number.isFinite(limit) && limit <= MAX_COST_LIMIT_USD ? limit : undefined;
}

function settingFrom(task: AiTaskId, value: unknown, fallback: AiTaskSetting): AiTaskSetting {
  if (!isRecord(value)) return fallback;
  const provider = AI_PROVIDER_IDS.find((id) => id === value.provider) ?? fallback.provider;
  // The page's embedding model cannot run a chat task, and a provider with no model for the task has none to pair with: the whole default stays together.
  // (A key provider that lacks a capability, like Ollama without web search, is kept: the page shows the problem and the task cannot be switched on.)
  if (provider !== fallback.provider && ((provider === "browser" && aiChoiceCapabilityProblem(task, provider) !== undefined) || suggestedAiModel(task, provider) === undefined)) return fallback;
  // A model belongs to its provider: after a provider that fell back, or a model that is not a fixed version, the default model is used.
  const stored = provider === value.provider && typeof value.model === "string" ? value.model.trim() : "";
  const model = stored !== "" && unpinnedModelProblem(provider, stored) === undefined ? stored : suggestedAiModel(task, provider) ?? fallback.model;
  const enabled = typeof value.enabled === "boolean" ? value.enabled : fallback.enabled;
  const limit = value.costLimitUsd;
  const costLimitUsd = typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && limit <= MAX_COST_LIMIT_USD ? limit : fallback.costLimitUsd;
  return { provider, model, enabled, costLimitUsd };
}

/** The saved task settings; the registry's defaults for every task or field that is missing, unreadable or invalid. Never throws. */
export function loadAiTaskSettings(storage: KeyValueStore | undefined): AiTaskSettings {
  const defaults = defaultAiTaskSettings();
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage?.getItem(AI_TASKS_STORAGE_KEY) ?? "null");
  } catch {
    return defaults;
  }
  if (!isRecord(parsed)) return defaults;
  return Object.fromEntries(AI_TASK_IDS.map((task) => [task, settingFrom(task, parsed[task], defaults[task])])) as AiTaskSettings;
}

/** Whether the settings differ from the registry's defaults in any task or field. */
export function aiTasksChanged(settings: AiTaskSettings): boolean {
  const defaults = defaultAiTaskSettings();
  return AI_TASK_IDS.some((task) => {
    const [a, b] = [settings[task], defaults[task]];
    return a.provider !== b.provider || a.model !== b.model || a.enabled !== b.enabled || a.costLimitUsd !== b.costLimitUsd;
  });
}

/** Saves the task settings; returns whether they were saved (a missing or full storage only means they are not kept). */
export function saveAiTaskSettings(storage: KeyValueStore | undefined, settings: AiTaskSettings): boolean {
  try {
    if (!storage) return false;
    storage.setItem(AI_TASKS_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** The providers a task can be given to: the ones the user set up, and the embedding model in the page, which needs no setup. */
export function configuredAiProviders(setUp: ReadonlySet<AiKeyProvider>): ReadonlySet<AiProviderId> {
  const configured = new Set<AiProviderId>(["browser"]);
  for (const provider of ["anthropic", "gemini", "ollama"] as const) if (setUp.has(provider)) configured.add(provider);
  return configured;
}

/** What a provider declares it can do. */
export function capabilitiesOfProvider(provider: AiProviderId): AiCapabilities {
  return provider === "browser" ? BROWSER_CAPABILITIES : aiCapabilitiesOf(provider);
}

/** Why a provider cannot be chosen for a task: a capability it lacks (which no setup fixes), or that the user has not set it up. */
export type AiChoiceProblem = { reason: "missing-capability"; capability: keyof AiCapabilities } | { reason: "not-set-up" };

/** The capability a task needs that `provider` lacks, or undefined. */
function aiChoiceCapabilityProblem(task: AiTaskId, provider: AiProviderId): keyof AiCapabilities | undefined {
  const capabilities = capabilitiesOfProvider(provider);
  return AI_TASKS[task].requires.find((needed) => !capabilities[needed]);
}

/** Why `provider` cannot serve `task`, or undefined when it can. A missing capability comes first, as setup would not help. */
export function aiChoiceProblem(task: AiTaskId, provider: AiProviderId, configured: ReadonlySet<AiProviderId>): AiChoiceProblem | undefined {
  const capability = aiChoiceCapabilityProblem(task, provider);
  if (capability) return { reason: "missing-capability", capability };
  return configured.has(provider) ? undefined : { reason: "not-set-up" };
}

export type AiModelProblem = "empty" | "latest" | "tag";

/** Why a model id is not accepted for a task (it must be a fixed version), or undefined when it is. */
export function aiModelProblem(provider: AiProviderId, model: string): AiModelProblem | undefined {
  if (unpinnedModelProblem(provider, model) === undefined) return undefined;
  if (model.trim() === "") return "empty";
  return /latest/i.test(model) ? "latest" : "tag";
}

/** What the presets are given: every provider the user has set up with what its adapter declares. The browser model is added by the presets. */
export function aiAvailability(configured: ReadonlySet<AiProviderId>): AiAvailability {
  const available: AiAvailability = {};
  for (const provider of configured) if (provider !== "browser") available[provider] = capabilitiesOfProvider(provider);
  return available;
}

/** Why a task a preset switched off is off: a provider problem, or the judge's need for a second model family. */
export type AiOffCause = AiChoiceProblem | { reason: "second-family" };

/**
 * The cause of a switched-off task, worked out from its setting and the providers in use. The preset gives the English
 * reason; this is what lets the page word it in the language of the user.
 */
export function aiOffCause(task: AiTaskId, setting: AiTaskSetting, inUse: ReadonlySet<AiProviderId>): AiOffCause {
  return aiChoiceProblem(task, setting.provider, new Set([...inUse, "browser" as const])) ?? { reason: "second-family" };
}

/** What a task that needs a provider adapter can run with: its provider and model, or why it cannot run. */
export type AiTaskPlan =
  | { ready: true; provider: Exclude<AiProviderId, "browser">; model: string }
  | { ready: false; reason: "off" | "not-set-up" | "missing-capability" };

/** Whether `task`, as the user set it up on the AI tasks page, can run now: it is on, its provider is set up and declares what the task needs. */
export function aiTaskPlan(task: AiTaskId, settings: AiTaskSettings, configured: ReadonlySet<AiProviderId>): AiTaskPlan {
  const { enabled, provider, model } = settings[task];
  if (!enabled) return { ready: false, reason: "off" };
  const problem = aiChoiceProblem(task, provider, configured);
  if (problem) return { ready: false, reason: problem.reason };
  // The browser model only embeds; it is already excluded by the capability check above.
  return provider === "browser" ? { ready: false, reason: "missing-capability" } : { ready: true, provider, model };
}
