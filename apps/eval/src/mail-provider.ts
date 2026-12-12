import { anthropicProvider, geminiProvider, JobRadarError, openAiCompatibleProvider, unpinnedModelProblem, type AiProvider, type Transport } from "@job-radar/core";
import { nodeTransport } from "@job-radar/core/node";
import type { MailClassifier } from "./mail-eval.js";

/** The providers a real run can use, with the environment variable that holds the key (named like the web app and the CLI name them). */
export const MAIL_EVAL_PROVIDERS = ["anthropic", "gemini", "openai", "ollama"] as const;
export type MailEvalProvider = (typeof MAIL_EVAL_PROVIDERS)[number];

const KEY_VARIABLES: Record<MailEvalProvider, string> = {
  anthropic: "JOB_RADAR_ANTHROPIC_API_KEY",
  gemini: "JOB_RADAR_GEMINI_API_KEY",
  openai: "JOB_RADAR_OPENAI_API_KEY",
  ollama: "JOB_RADAR_OLLAMA_API_KEY",
};

export interface RealMailClassifierOptions {
  provider: MailEvalProvider;
  /** A pinned model id, never "latest". */
  model: string;
  /** Where the key is read from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network; defaults to the Node transport. */
  transport?: Transport;
}

/** A thinking model spends part of the answer limit on thinking; the answer itself is four short fields. */
const MAX_TOKENS = 4096;

/**
 * The classifier of a real run: the named provider with the key from the environment (`JOB_RADAR_<PROVIDER>_API_KEY`;
 * Ollama needs none) and a pinned model id. The only place of the eval app that touches the network. Throws
 * `INVALID_OPTION` for a model that is not pinned, and `UNAUTHORIZED` for a missing key, before anything is sent.
 */
export function realMailClassifier({ provider, model, env = process.env, transport = nodeTransport() }: RealMailClassifierOptions): MailClassifier {
  // The registry's check knows no OpenAI; its only provider-specific rule is the tag of an Ollama id.
  const problem = unpinnedModelProblem(provider === "openai" ? "anthropic" : provider, model);
  if (problem !== undefined) throw new JobRadarError("INVALID_OPTION", `--model: ${problem}`);
  const variable = KEY_VARIABLES[provider];
  const apiKey = env[variable]?.trim() ?? "";
  if (apiKey === "" && provider !== "ollama") throw new JobRadarError("UNAUTHORIZED", `${variable} is not set: a real run needs the key of the provider in the environment`);
  const adapter: AiProvider =
    provider === "anthropic"
      ? anthropicProvider({ transport, apiKey, maxTokens: MAX_TOKENS })
      : provider === "gemini"
        ? geminiProvider({ transport, apiKey, maxTokens: MAX_TOKENS * 4 })
        : openAiCompatibleProvider({ transport, flavor: provider, ...(apiKey === "" ? {} : { apiKey }), maxTokens: MAX_TOKENS * 4 });
  return { providerId: provider, model, fake: false, providerFor: () => adapter };
}
