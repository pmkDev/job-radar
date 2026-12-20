import {
  anthropicProvider,
  geminiProvider,
  instrumentAiProvider,
  JobRadarError,
  noopTelemetrySink,
  OPENAI_PINNED_MODEL,
  openAiCompatibleProvider,
  suggestedAiModel,
  type AiCallContext,
  type AiCapabilities,
  type AiProvider,
  type AiTelemetrySink,
  type Transport,
} from "@job-radar/core";

/**
 * The AI providers that take a key, with the name of the variable their key has in the key entry of the
 * browser's `localStorage` (see `key-store.ts`), named like the CLI names its keys.
 */
export const AI_KEY_VARS = {
  anthropic: "JOB_RADAR_ANTHROPIC_API_KEY",
  gemini: "JOB_RADAR_GEMINI_API_KEY",
  openai: "JOB_RADAR_OPENAI_API_KEY",
  ollama: "JOB_RADAR_OLLAMA_API_KEY",
} as const;

export type AiKeyProvider = keyof typeof AI_KEY_VARS;
export const AI_KEY_PROVIDERS = Object.keys(AI_KEY_VARS) as AiKeyProvider[];

/** Where a user gets the key of a provider (for Ollama, where to get Ollama). */
export const AI_KEY_URLS: Record<AiKeyProvider, string> = {
  anthropic: "https://console.anthropic.com/settings/keys",
  gemini: "https://aistudio.google.com/app/apikey",
  openai: "https://platform.openai.com/api-keys",
  ollama: "https://ollama.com/download",
};

/** The providers whose address is part of their setup: OpenAI and Ollama share one adapter, with an endpoint. */
export type AiEndpointProvider = "openai" | "ollama";
export const AI_ENDPOINT_PROVIDERS: readonly AiEndpointProvider[] = ["openai", "ollama"];

export function hasEndpoint(provider: AiKeyProvider): provider is AiEndpointProvider {
  return provider === "openai" || provider === "ollama";
}

/** Whether the provider works without a key: a local Ollama needs none (a proxy in front of it may). */
export function isKeyOptional(provider: AiKeyProvider): boolean {
  return provider === "ollama";
}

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
export type AiKeyFailure = "rejected" | "rate-limited" | "network" | "ollama-unreachable" | "ollama-refused" | "model-missing" | "endpoint-not-found" | "other";

export type AiKeyTestResult = { result: "working" } | { result: "failed"; reason: AiKeyFailure };

/**
 * Sends one cheap request with a key and says how it went. `endpoint` is given for the providers that have one
 * (OpenAI, Ollama); `key` is empty for an Ollama without a key.
 */
export type AiKeyTester = (provider: AiKeyProvider, key: string, endpoint?: string) => Promise<AiKeyTestResult>;

const KEY_TEST_MAX_TOKENS = 32;

/**
 * The limit for the providers whose models think before they answer (Gemini, OpenAI, Ollama): the thinking counts
 * against it, and with too little room a working key would get an answer without any text. 512 tokens cost under a cent.
 */
const KEY_TEST_THINKING_MAX_TOKENS = 512;

/** Which endpoint the adapters with an endpoint use, and whether a custom one is allowed (only in the local web app). */
interface EndpointUse {
  endpoint?: string | undefined;
  customEndpoint: boolean;
  /** Endpoints of a self-hosted build that pass without `customEndpoint`. */
  allowedEndpoints?: readonly string[];
}

/** What the key test of a provider needs besides its adapter. */
interface KeyedProvider {
  adapter: (transport: Transport, apiKey: string, endpoint: EndpointUse) => AiProvider;
  /** The model the provider's own preset assigns to the reranking task, the one with the smallest answers. */
  testModel: string;
}

/** The model the presets give a provider for the reranking task, the one with the smallest answers; read from the task registry's model table and not repeated here. */
function rerankingModelOf(provider: "anthropic" | "gemini" | "ollama"): string {
  const model = suggestedAiModel("reranking", provider);
  if (model === undefined) throw new JobRadarError("INVALID_CONFIG", `The task registry has no reranking model for ${provider}`);
  return model;
}

/** The adapter of each provider that takes a key. */
const PROVIDERS: Record<AiKeyProvider, KeyedProvider> = {
  anthropic: {
    adapter: (transport, apiKey) => anthropicProvider({ transport, apiKey, maxTokens: KEY_TEST_MAX_TOKENS }),
    testModel: rerankingModelOf("anthropic"),
  },
  gemini: {
    adapter: (transport, apiKey) => geminiProvider({ transport, apiKey, maxTokens: KEY_TEST_THINKING_MAX_TOKENS }),
    testModel: rerankingModelOf("gemini"),
  },
  openai: {
    adapter: (transport, apiKey, { endpoint, customEndpoint, allowedEndpoints }) =>
      openAiCompatibleProvider({ transport, flavor: "openai", apiKey, customEndpoint, ...(allowedEndpoints ? { allowedEndpoints } : {}), maxTokens: KEY_TEST_THINKING_MAX_TOKENS, ...(endpoint ? { endpoint } : {}) }),
    testModel: OPENAI_PINNED_MODEL,
  },
  ollama: {
    // The model the preset assigns thinks before it answers, and the thinking counts against the limit.
    adapter: (transport, apiKey, { endpoint, customEndpoint, allowedEndpoints }) =>
      openAiCompatibleProvider({ transport, flavor: "ollama", apiKey, customEndpoint, ...(allowedEndpoints ? { allowedEndpoints } : {}), maxTokens: KEY_TEST_THINKING_MAX_TOKENS, ...(endpoint ? { endpoint } : {}) }),
    testModel: rerankingModelOf("ollama"),
  },
};

const KEY_TEST_SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } as const;

function failureOf(provider: AiKeyProvider, error: unknown): AiKeyFailure {
  if (!(error instanceof JobRadarError)) return "other";
  if (error.code === "UNAUTHORIZED") return "rejected";
  if (error.code === "RATE_LIMITED") return "rate-limited";
  if (error.code === "MODEL_NOT_FOUND") return "model-missing";
  if (error.code === "ENDPOINT_NOT_FOUND") return "endpoint-not-found";
  // Ollama answered 403 to a request that carried a key: the page's origin or a proxy in front of Ollama refused it.
  if (error.code === "REQUEST_REFUSED") return "ollama-refused";
  // A failed connection to Ollama most often means that its origin setting does not allow this page.
  if (error.code === "NETWORK") return provider === "ollama" ? "ollama-unreachable" : "network";
  return "other";
}

/**
 * The key test of the web app: one request of at most a few tokens to the cheapest model of the reranking task.
 * Any answer that is a success counts as a working key; the answer's content is not looked at. The call leaves a
 * record in `telemetry` like any other AI call, when a sink is given. The record names no task: the test is no work of a
 * registry task, and giving it the reranking task (whose model it borrows) would add its calls to that task's cost and error rate.
 */
export function aiKeyTester(transport: Transport, customEndpoint = false, telemetry: AiTelemetrySink = noopTelemetrySink, allowedEndpoints: readonly string[] = []): AiKeyTester {
  return async (providerId, key, endpoint) => {
    try {
      const { generateStructured } = instrumentAiProvider(PROVIDERS[providerId].adapter(transport, key, { endpoint, customEndpoint, allowedEndpoints }), telemetry);
      // An adapter that cannot send the request must not pass the test.
      if (!generateStructured) return { result: "failed", reason: "other" };
      await generateStructured({ model: PROVIDERS[providerId].testModel, prompt: 'Answer with {"ok": true}.', schema: KEY_TEST_SCHEMA });
      return { result: "working" };
    } catch (error) {
      // The recording wrapper checks the answer against the schema; an answer that does not follow it still came from the provider, so the key works.
      if (error instanceof JobRadarError && error.code === "INVALID_MODEL_OUTPUT") return { result: "working" };
      return { result: "failed", reason: failureOf(providerId, error) };
    }
  };
}

const NO_TRANSPORT: Transport = async () => {
  throw new JobRadarError("NETWORK", "No request is sent to read a provider's capabilities");
};

/** What the provider's adapter declares it can do; it is read from the adapter, not repeated here. */
export function aiCapabilitiesOf(provider: AiKeyProvider): AiCapabilities {
  return PROVIDERS[provider].adapter(NO_TRANSPORT, "", { customEndpoint: false }).capabilities;
}

/** The pinned model the provider's key test uses; for Ollama, the model that has to be installed. */
export function aiTestModelOf(provider: AiKeyProvider): string {
  return PROVIDERS[provider].testModel;
}

/**
 * Builds the adapter of a provider for real work (not the few tokens of a key test); `key` is empty for an Ollama without a key.
 * `context` names the task and prompt version that every record of the provider's calls carries (see `ai-calls.ts`).
 */
export type AiProviderFactory = (provider: AiKeyProvider, key: string, endpoint?: string, context?: AiCallContext) => AiProvider;

/** The provider factory of the web app: the adapters send their requests through `transport`. */
export function aiProviderFactory(transport: Transport, customEndpoint = false, telemetry: AiTelemetrySink = noopTelemetrySink, allowedEndpoints: readonly string[] = []): AiProviderFactory {
  return withTelemetry(adapterFactory(transport, customEndpoint, allowedEndpoints), telemetry);
}

/** The same factory, with every provider it builds reporting its calls to `telemetry`, each record with the task and prompt version of the call's context; with the default sink the providers are the factory's own. */
export function withTelemetry(factory: AiProviderFactory, telemetry: AiTelemetrySink): AiProviderFactory {
  return (provider, apiKey, endpoint, context = {}) => instrumentAiProvider(factory(provider, apiKey, endpoint), telemetry, context);
}

function adapterFactory(transport: Transport, customEndpoint: boolean, allowedEndpoints: readonly string[]): AiProviderFactory {
  return (provider, apiKey, endpoint) => {
    switch (provider) {
      case "anthropic":
        return anthropicProvider({ transport, apiKey });
      case "gemini":
        return geminiProvider({ transport, apiKey });
      case "openai":
      case "ollama":
        return openAiCompatibleProvider({ transport, flavor: provider, apiKey, customEndpoint, allowedEndpoints, ...(endpoint ? { endpoint } : {}) });
    }
  };
}
