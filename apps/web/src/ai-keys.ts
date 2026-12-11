import { anthropicProvider, applyAiPreset, geminiProvider, JobRadarError, type AiCapabilities, type AiProvider, type Transport } from "@job-radar/core";

/**
 * The AI providers that take a key, with the name of the variable their key has in the key entry of the
 * browser's `localStorage` (see `key-store.ts`), named like the CLI names its keys.
 */
export const AI_KEY_VARS = { anthropic: "JOB_RADAR_ANTHROPIC_API_KEY", gemini: "JOB_RADAR_GEMINI_API_KEY" } as const;

export type AiKeyProvider = keyof typeof AI_KEY_VARS;
export const AI_KEY_PROVIDERS = Object.keys(AI_KEY_VARS) as AiKeyProvider[];

/** The AI keys of one visit. `remembered` holds the providers whose key is written to the browser's key entry. */
export interface AiKeys {
  keys: Readonly<Partial<Record<AiKeyProvider, string>>>;
  remembered: ReadonlySet<AiKeyProvider>;
}

/** What the key entry holds, split into the source keys and the AI keys (which are then all remembered ones). */
export function splitStoredKeys(stored: Readonly<Record<string, string>>): { sourceKeys: Record<string, string>; ai: AiKeys } {
  const aiVars = new Set<string>(Object.values(AI_KEY_VARS));
  const sourceKeys = Object.fromEntries(Object.entries(stored).filter(([name]) => !aiVars.has(name)));
  const keys: Partial<Record<AiKeyProvider, string>> = {};
  for (const provider of AI_KEY_PROVIDERS) {
    const value = stored[AI_KEY_VARS[provider]];
    if (value !== undefined) keys[provider] = value;
  }
  return { sourceKeys, ai: { keys, remembered: new Set(Object.keys(keys) as AiKeyProvider[]) } };
}

/** What the key entry is to hold: the source keys, and the AI keys of the providers that are remembered. Nothing else of the AI keys is written. */
export function storedKeysOf(sourceKeys: Readonly<Record<string, string>>, { keys, remembered }: AiKeys): Record<string, string> {
  const stored = { ...sourceKeys };
  for (const provider of AI_KEY_PROVIDERS) {
    const value = keys[provider];
    if (value !== undefined && remembered.has(provider)) stored[AI_KEY_VARS[provider]] = value;
  }
  return stored;
}

/** `remembered` with the provider added or removed. */
export function withRemembered(remembered: ReadonlySet<AiKeyProvider>, provider: AiKeyProvider, on: boolean): Set<AiKeyProvider> {
  const next = new Set(remembered);
  if (on) next.add(provider);
  else next.delete(provider);
  return next;
}

/** Why a key test failed, in words that never hold the key. */
export type AiKeyFailure = "rejected" | "rate-limited" | "network" | "other";

export type AiKeyTestResult = { result: "working" } | { result: "failed"; reason: AiKeyFailure };

/** Sends one cheap request with a key and says how it went. */
export type AiKeyTester = (provider: AiKeyProvider, key: string) => Promise<AiKeyTestResult>;

const KEY_TEST_MAX_TOKENS = 32;

/** What the key test of a provider needs besides its adapter. */
interface KeyedProvider {
  adapter: (transport: Transport, apiKey: string) => AiProvider;
  /** The model the provider's own preset assigns to the reranking task, the one with the smallest answers. */
  testModel: string;
}

/** The reranking model of a provider's own preset, read from the task registry and not repeated here. */
function rerankingModelOf(preset: "anthropic-only" | "gemini-only"): string {
  const capabilities = { structuredOutput: true, pdfInput: true, embeddings: false, webSearch: true };
  return applyAiPreset(preset, { [preset === "gemini-only" ? "gemini" : "anthropic"]: capabilities }).settings.reranking.model;
}

/** The adapter of each provider that takes a key. */
const PROVIDERS: Record<AiKeyProvider, KeyedProvider> = {
  anthropic: {
    adapter: (transport, apiKey) => anthropicProvider({ transport, apiKey, maxTokens: KEY_TEST_MAX_TOKENS }),
    testModel: rerankingModelOf("anthropic-only"),
  },
  gemini: {
    // A Gemini model spends part of the limit on thinking; with too little room it answers without any text and a working key would fail the test. 512 tokens cost under a cent.
    adapter: (transport, apiKey) => geminiProvider({ transport, apiKey, maxTokens: KEY_TEST_MAX_TOKENS * 16 }),
    testModel: rerankingModelOf("gemini-only"),
  },
};

const KEY_TEST_SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } as const;

function failureOf(error: unknown): AiKeyFailure {
  if (!(error instanceof JobRadarError)) return "other";
  if (error.code === "UNAUTHORIZED") return "rejected";
  if (error.code === "RATE_LIMITED") return "rate-limited";
  if (error.code === "NETWORK") return "network";
  return "other";
}

/**
 * The key test of the web app: one request of at most a few tokens to the cheapest model of the reranking task.
 * Any answer that is a success counts as a working key; the answer's content is not looked at.
 */
export function aiKeyTester(transport: Transport): AiKeyTester {
  return async (providerId, key) => {
    try {
      const { generateStructured } = PROVIDERS[providerId].adapter(transport, key);
      // An adapter that cannot send the request must not pass the test.
      if (!generateStructured) return { result: "failed", reason: "other" };
      await generateStructured({ model: PROVIDERS[providerId].testModel, prompt: 'Answer with {"ok": true}.', schema: KEY_TEST_SCHEMA });
      return { result: "working" };
    } catch (error) {
      return { result: "failed", reason: failureOf(error) };
    }
  };
}

const NO_TRANSPORT: Transport = async () => {
  throw new JobRadarError("NETWORK", "No request is sent to read a provider's capabilities");
};

/** What the provider's adapter declares it can do; it is read from the adapter, not repeated here. */
export function aiCapabilitiesOf(provider: AiKeyProvider): AiCapabilities {
  return PROVIDERS[provider].adapter(NO_TRANSPORT, "").capabilities;
}
