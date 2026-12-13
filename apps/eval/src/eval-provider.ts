import { anthropicProvider, geminiProvider, JobRadarError, openAiCompatibleProvider, type AiProvider, type Transport } from "@job-radar/core";
import { CLAUDE_CODE_TOKEN_VARIABLE, claudeCodeProvider, type SpawnClaude } from "./claude-code-provider.js";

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

/**
 * How a stage reached its model: `api` over the provider's API with its key, `claude-code` through Claude Code headless with
 * the OAuth token of a subscription, `local` for the browser model embedded in Node, `fake` for the runner's fake model.
 */
export type ModelTransport = "api" | "claude-code" | "local" | "fake";

/** What the report says under a run that asked Claude through Claude Code, so that nobody takes its numbers for an API run's. */
export const CLAUDE_CODE_CAVEAT =
  "Claude ran through Claude Code headless (claude -p) with a subscription OAuth token, not over the API: there is no temperature setting, Claude Code adds its own context around the request, and the subscription's quota is consumed, not USD (the cost shown is what the CLI reports, total_cost_usd, at API prices). The numbers are not comparable 1:1 with a run over the API.";

/** A real provider's adapter and how it reaches the model. */
export interface EvalAccess {
  adapter: AiProvider;
  transport: "api" | "claude-code";
}

/** What is missing when a provider has no credential: its key, and for Anthropic the OAuth token too. */
export function missingCredential(provider: EvalProvider): string {
  return provider === "anthropic" ? `${KEY_VARIABLES.anthropic} is not set, nor ${CLAUDE_CODE_TOKEN_VARIABLE}` : `${KEY_VARIABLES[provider]} is not set`;
}

/**
 * The adapter of a provider from the credentials in the environment. The API key wins: with `JOB_RADAR_<PROVIDER>_API_KEY` set
 * the request goes over the API. Anthropic without a key but with `CLAUDE_CODE_OAUTH_TOKEN` goes through Claude Code headless;
 * the OAuth token is never sent as an API key. Undefined when a provider that needs a credential has none.
 */
export function evalAccess(
  provider: EvalProvider,
  env: Readonly<Record<string, string | undefined>>,
  transport: Transport,
  maxTokens: number,
  spawnClaude?: SpawnClaude,
): EvalAccess | undefined {
  const key = keyFromEnvironment(provider, env);
  if (key !== "" || !needsKey(provider)) return { adapter: evalAdapter(provider, key, transport, maxTokens), transport: "api" };
  const token = provider === "anthropic" ? (env[CLAUDE_CODE_TOKEN_VARIABLE]?.trim() ?? "") : "";
  if (token === "") return undefined;
  return { adapter: claudeCodeProvider({ oauthToken: token, env, ...(spawnClaude === undefined ? {} : { spawn: spawnClaude }) }), transport: "claude-code" };
}
