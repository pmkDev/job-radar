import { anthropicProvider, geminiProvider, JobRadarError, openAiCompatibleProvider, type AiProvider, type Transport } from "@job-radar/core";

/** The providers a real run can use, with the environment variable that holds the key (named like the web app and the CLI name them). */
export const EVAL_PROVIDERS = ["anthropic", "gemini", "openai", "ollama"] as const;
export type EvalProvider = (typeof EVAL_PROVIDERS)[number];

export const KEY_VARIABLES: Readonly<Record<EvalProvider, string>> = {
  anthropic: "JOB_RADAR_ANTHROPIC_API_KEY",
  gemini: "JOB_RADAR_GEMINI_API_KEY",
  openai: "JOB_RADAR_OPENAI_API_KEY",
  ollama: "JOB_RADAR_OLLAMA_API_KEY",
};

/** The key of a provider from the environment, trimmed; empty when it is not set. A local Ollama needs none. */
export function keyFromEnvironment(provider: EvalProvider, env: Readonly<Record<string, string | undefined>>): string {
  return env[KEY_VARIABLES[provider]]?.trim() ?? "";
}

/** Whether a real run with the provider needs a key. */
export const needsKey = (provider: EvalProvider): boolean => provider !== "ollama";

/**
 * The adapter of a provider with its key. The key goes to the adapter only: it is sent in a header, and the adapters keep
 * it out of every error message. Throws `UNAUTHORIZED`, before anything is sent, for a missing key.
 * A thinking model spends part of the answer limit on thinking, so Gemini and the OpenAI-compatible services get a larger one.
 */
export function evalAdapter(provider: EvalProvider, apiKey: string, transport: Transport, maxTokens: number): AiProvider {
  if (apiKey === "" && needsKey(provider)) throw new JobRadarError("UNAUTHORIZED", `${KEY_VARIABLES[provider]} is not set: a real run needs the key of the provider in the environment`);
  if (provider === "anthropic") return anthropicProvider({ transport, apiKey, maxTokens });
  if (provider === "gemini") return geminiProvider({ transport, apiKey, maxTokens: maxTokens * 4 });
  return openAiCompatibleProvider({ transport, flavor: provider, ...(apiKey === "" ? {} : { apiKey }), maxTokens: maxTokens * 4 });
}
