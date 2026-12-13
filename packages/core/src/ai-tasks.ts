import type { AiCapabilities } from "./ai-provider.js";
import { BROWSER_EMBEDDING_MODEL_ID } from "./browser-model.js";

/**
 * The task registry and the presets. Every AI task of the seven AI specs has one entry with a default provider,
 * a pinned model id, an on/off flag and a cost limit. A preset assigns a provider and model to every task,
 * switches off what the chosen providers cannot do and says why.
 */

export const AI_TASK_IDS = [
  "cv-extraction",
  "embedding",
  "reranking",
  "explanation",
  "judge",
  "research",
  "mail-classification",
  "rejection-summary",
  "cv-generation",
] as const;

export type AiTaskId = (typeof AI_TASK_IDS)[number];

export const AI_PROVIDER_IDS = ["anthropic", "gemini", "ollama", "browser"] as const;

/** `browser` is the embedding model that runs in the page itself; it needs no key and is always there. */
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export interface AiProviderInfo {
  label: string;
  /** Runs on the user's machine: no per-token price. */
  local: boolean;
}

export const AI_PROVIDERS: Readonly<Record<AiProviderId, AiProviderInfo>> = {
  anthropic: { label: "Anthropic", local: false },
  gemini: { label: "Gemini", local: false },
  ollama: { label: "Ollama", local: true },
  browser: { label: "Browser", local: true },
};

/** The providers the user has, with what each of them can do. The browser embedding model is added by the presets. */
export type AiAvailability = Partial<Record<AiProviderId, AiCapabilities>>;

export interface AiTaskSetting {
  provider: AiProviderId;
  /** A pinned model id, never "latest". */
  model: string;
  enabled: boolean;
  /** USD one operation of this task may cost before the user is asked to confirm. */
  costLimitUsd: number;
}

export type AiTaskSettings = Readonly<Record<AiTaskId, AiTaskSetting>>;

export interface AiTaskDefinition {
  id: AiTaskId;
  label: string;
  /** Capabilities the provider of this task must declare. */
  requires: readonly (keyof AiCapabilities)[];
  /** The setting before any preset is applied: Anthropic models, the judge off. A preset replaces the provider and model of the judge. */
  defaults: AiTaskSetting;
}

// Changing a pinned model id below: open a PR first, run the evals against the baseline (apps/eval/README.md), and commit
// the new baseline or results table in the same PR. The `pin-guard` job of the ci workflow fails a PR that changes a pin
// without them, unless the PR description has a line "manual merge: <reason>".
const SONNET = "claude-sonnet-5-5";
const HAIKU = "claude-haiku-5-5";
/** Cheap models only: where a newer model of the same price class exists, it is pinned. No Pro model in the presets. */
const GEMINI_FLASH = "gemini-3.5-flash";
const GEMINI_EMBEDDING = "gemini-embedding-2";
/**
 * The pinned OpenAI model: the cheapest current text model. OpenAI is not in the task registry or the presets yet,
 * so only the key test uses it. Id and price (0.10 / 0.50 USD per million tokens, checked 2026-12-12) come from the
 * price aggregator benchlm.ai/openai/api-pricing, because openai.com is blocked where this was written: confirm both
 * against OpenAI's own model list and pricing page.
 */
export const OPENAI_PINNED_MODEL = "gpt-6-luna";
const OLLAMA_CHAT = "qwen3:14b";
const OLLAMA_EMBEDDING = "nomic-embed-text:v1.5";
const BROWSER_EMBEDDING = BROWSER_EMBEDDING_MODEL_ID;

function defaults(provider: AiProviderId, model: string, costLimitUsd: number, enabled = true): AiTaskSetting {
  return { provider, model, enabled, costLimitUsd };
}

export const AI_TASKS: Readonly<Record<AiTaskId, AiTaskDefinition>> = {
  "cv-extraction": { id: "cv-extraction", label: "CV extraction", requires: ["structuredOutput"], defaults: defaults("anthropic", SONNET, 0.5) },
  embedding: { id: "embedding", label: "Embeddings", requires: ["embeddings"], defaults: defaults("browser", BROWSER_EMBEDDING, 0.25) },
  reranking: { id: "reranking", label: "Reranking", requires: ["structuredOutput"], defaults: defaults("anthropic", HAIKU, 1) },
  explanation: { id: "explanation", label: "Explanation", requires: ["structuredOutput"], defaults: defaults("anthropic", SONNET, 0.25) },
  judge: { id: "judge", label: "Judge", requires: ["structuredOutput"], defaults: defaults("gemini", GEMINI_FLASH, 0.5, false) },
  research: { id: "research", label: "Employer research", requires: ["webSearch"], defaults: defaults("anthropic", SONNET, 1) },
  "mail-classification": { id: "mail-classification", label: "Mail classification", requires: ["structuredOutput"], defaults: defaults("anthropic", HAIKU, 0.1) },
  "rejection-summary": { id: "rejection-summary", label: "Rejection summary", requires: ["structuredOutput"], defaults: defaults("anthropic", SONNET, 0.25) },
  "cv-generation": { id: "cv-generation", label: "CV generation", requires: ["structuredOutput"], defaults: defaults("anthropic", SONNET, 0.5) },
};

/** The task registry in its default state. */
export function defaultAiTaskSettings(): AiTaskSettings {
  return Object.fromEntries(AI_TASK_IDS.map((id) => [id, { ...AI_TASKS[id].defaults }])) as AiTaskSettings;
}

/**
 * The model family of a model id: its leading letters ("claude-sonnet-5-5" and "claude-haiku-5-5" are "claude",
 * "qwen3:14b" is "qwen"). Two models of one family share training data and tend to share biases.
 */
export function modelFamily(model: string): string {
  return /^[a-z]+/.exec(model.toLowerCase())?.[0] ?? model.toLowerCase();
}

/** Why a model id is not a fixed version, or undefined when it is. Applies to every provider; Ollama ids need a tag. */
export function unpinnedModelProblem(provider: AiProviderId, model: string): string | undefined {
  if (model.trim() === "") return "The model id is empty";
  if (/latest/i.test(model)) return `"${model}" is not a fixed version`;
  if (provider === "ollama" && !/:.+/.test(model)) return `"${model}" has no tag, which means "latest"`;
  return undefined;
}

/** A warning when the judge and the explanation task, both on, use models of one family; otherwise undefined. */
export function sameFamilyWarning(settings: AiTaskSettings): string | undefined {
  const { judge, explanation } = settings;
  if (!judge.enabled || !explanation.enabled) return undefined;
  const family = modelFamily(explanation.model);
  if (modelFamily(judge.model) !== family) return undefined;
  return `The judge ("${judge.model}") and the explanation ("${explanation.model}") use the same model family (${family}); the judge may favour its own family's answers`;
}

export const AI_PRESET_IDS = ["anthropic-only", "gemini-only", "ollama-only", "several"] as const;
export type AiPresetId = (typeof AI_PRESET_IDS)[number];

export const AI_PRESET_LABELS: Readonly<Record<AiPresetId, string>> = {
  "anthropic-only": "Anthropic only",
  "gemini-only": "Gemini only",
  "ollama-only": "Ollama only",
  several: "Several providers",
};

export interface DisabledAiTask {
  task: AiTaskId;
  reason: string;
}

export interface AiPresetResult {
  settings: AiTaskSettings;
  /** Every task the preset switched off, with the reason. */
  disabled: DisabledAiTask[];
  warnings: string[];
}

interface Choice {
  provider: AiProviderId;
  model: string;
  /** Set when the task has to be off whatever the provider can do. */
  offReason?: string;
}

type Plan = Record<AiTaskId, Choice | { offReason: string }>;

/** What the embedding model in the page can do: embeddings, nothing else. */
export const BROWSER_CAPABILITIES: AiCapabilities = { structuredOutput: false, pdfInput: false, embeddings: true, webSearch: false };

/** The models one provider gets for the tasks it can serve. Embeddings and research depend on its capabilities. */
const PROVIDER_MODELS: Readonly<Record<Exclude<AiProviderId, "browser">, Readonly<Record<Exclude<AiTaskId, "embedding">, string>> & { embedding?: string }>> = {
  anthropic: {
    "cv-extraction": SONNET,
    reranking: HAIKU,
    explanation: SONNET,
    judge: SONNET,
    research: SONNET,
    "mail-classification": HAIKU,
    "rejection-summary": SONNET,
    "cv-generation": SONNET,
  },
  gemini: {
    "cv-extraction": GEMINI_FLASH,
    reranking: GEMINI_FLASH,
    explanation: GEMINI_FLASH,
    judge: GEMINI_FLASH,
    research: GEMINI_FLASH,
    "mail-classification": GEMINI_FLASH,
    "rejection-summary": GEMINI_FLASH,
    "cv-generation": GEMINI_FLASH,
    embedding: GEMINI_EMBEDDING,
  },
  ollama: {
    "cv-extraction": OLLAMA_CHAT,
    reranking: OLLAMA_CHAT,
    explanation: OLLAMA_CHAT,
    judge: OLLAMA_CHAT,
    research: OLLAMA_CHAT,
    "mail-classification": OLLAMA_CHAT,
    "rejection-summary": OLLAMA_CHAT,
    "cv-generation": OLLAMA_CHAT,
    embedding: OLLAMA_EMBEDDING,
  },
};

/**
 * The pinned model the presets give a provider for a task, or undefined when the provider has none for it
 * (Anthropic has no embedding model, the browser model does embeddings only). Used when a task is moved to another provider.
 */
export function suggestedAiModel(task: AiTaskId, provider: AiProviderId): string | undefined {
  if (provider === "browser") return task === "embedding" ? BROWSER_EMBEDDING : undefined;
  return PROVIDER_MODELS[provider][task];
}

const BROWSER_CHOICE: Choice = { provider: "browser", model: BROWSER_EMBEDDING };

function chosen(provider: Exclude<AiProviderId, "browser">, task: Exclude<AiTaskId, "embedding">): Choice {
  return { provider, model: PROVIDER_MODELS[provider][task] };
}

/** The provider's own embedding model, or the browser model for a provider without one. */
function embeddingChoice(provider: Exclude<AiProviderId, "browser">): Choice {
  const model = PROVIDER_MODELS[provider].embedding;
  return model ? { provider, model } : BROWSER_CHOICE;
}

function singleProviderPlan(provider: Exclude<AiProviderId, "browser">, embedding: Choice): Plan {
  const judge = { ...chosen(provider, "judge"), offReason: `A judge needs a model from a second family, and ${AI_PROVIDERS[provider].label} alone is one` };
  const chatTasks = AI_TASK_IDS.filter((task): task is Exclude<AiTaskId, "embedding"> => task !== "embedding");
  const plan = Object.fromEntries(chatTasks.map((task) => [task, chosen(provider, task)])) as Plan;
  return { ...plan, embedding, judge };
}

/** The first provider of `order` that the user has, if any. */
function firstAvailable(order: readonly Exclude<AiProviderId, "browser">[], available: AiAvailability): Exclude<AiProviderId, "browser"> | undefined {
  return order.find((provider) => available[provider] !== undefined);
}

function severalPlan(available: AiAvailability): Plan {
  const base = firstAvailable(["anthropic", "gemini", "ollama"], available);
  if (!base) {
    const none = { offReason: "No AI provider is set up" };
    return { ...singleProviderPlan("anthropic", BROWSER_CHOICE), "cv-extraction": none, reranking: none, explanation: none, judge: { ...chosen("anthropic", "judge"), ...none }, research: none, "mail-classification": none, "rejection-summary": none, "cv-generation": none };
  }
  const embedding = available.ollama?.embeddings === true ? embeddingChoice("ollama") : embeddingChoice(base);
  const plan = singleProviderPlan(base, embedding);

  const explanationFamily = modelFamily(PROVIDER_MODELS[base].explanation);
  const judgeProvider = (["gemini", "anthropic", "ollama"] as const).find(
    (provider) => available[provider]?.structuredOutput === true && modelFamily(PROVIDER_MODELS[provider].judge) !== explanationFamily,
  );
  const judge: Choice = judgeProvider
    ? chosen(judgeProvider, "judge")
    : { ...chosen(base, "judge"), offReason: "A judge needs a model from a second family, and only one family is set up" };
  return { ...plan, judge };
}

function planFor(preset: AiPresetId, available: AiAvailability): Plan {
  switch (preset) {
    case "anthropic-only":
      return singleProviderPlan("anthropic", BROWSER_CHOICE);
    case "gemini-only":
      return singleProviderPlan("gemini", embeddingChoice("gemini"));
    case "ollama-only":
      return singleProviderPlan("ollama", embeddingChoice("ollama"));
    case "several":
      return severalPlan(available);
  }
}

/** Why a task cannot run on the provider the preset chose, or undefined when it can. */
function providerProblem(task: AiTaskId, provider: AiProviderId, available: AiAvailability): string | undefined {
  const capabilities = available[provider];
  const label = AI_PROVIDERS[provider].label;
  if (!capabilities) return `${label} is not set up`;
  const missing = AI_TASKS[task].requires.find((capability) => !capabilities[capability]);
  if (!missing) return undefined;
  const what: Record<keyof AiCapabilities, string> = {
    structuredOutput: "structured output",
    pdfInput: "PDF input",
    embeddings: "embeddings",
    webSearch: "web search",
  };
  return `${label} has no ${what[missing]}, which ${AI_TASKS[task].label.toLowerCase()} needs`;
}

/**
 * Assigns a provider and model to every task. A task the chosen providers cannot do is switched off and gets a
 * reason; its setting keeps the provider and model the preset chose for it, or the registry default when the preset chose none (for the judge, the preset's own provider, so the default follows the preset). `available` says which providers the user
 * has and what each declares; the browser embedding model is always available.
 */
export function applyAiPreset(preset: AiPresetId, available: AiAvailability): AiPresetResult {
  const withBrowser: AiAvailability = { ...available, browser: BROWSER_CAPABILITIES };
  const plan = planFor(preset, withBrowser);
  const disabled: DisabledAiTask[] = [];

  const entries = AI_TASK_IDS.map((task) => {
    const choice = plan[task];
    const fallback = AI_TASKS[task].defaults;
    const provider = "provider" in choice ? choice.provider : fallback.provider;
    const model = "model" in choice ? choice.model : fallback.model;
    const reason = choice.offReason ?? providerProblem(task, provider, withBrowser);
    if (reason) disabled.push({ task, reason });
    return [task, { provider, model, enabled: reason === undefined, costLimitUsd: fallback.costLimitUsd }] as const;
  });

  const settings = Object.fromEntries(entries) as AiTaskSettings;
  const warning = sameFamilyWarning(settings);
  return { settings, disabled, warnings: warning ? [warning] : [] };
}
