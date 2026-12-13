import { JobRadarError, unpinnedModelProblem, type Transport } from "@job-radar/core";
import { nodeTransport } from "@job-radar/core/node";
import type { CostCeiling } from "./cost-ceiling.js";
import type { SpawnClaude } from "./claude-code-provider.js";
import { missingCredential, evalAccess, type EvalProvider } from "./eval-provider.js";
import type { MailClassifier } from "./mail-eval.js";

export { EVAL_PROVIDERS as MAIL_EVAL_PROVIDERS, type EvalProvider as MailEvalProvider } from "./eval-provider.js";

export interface RealMailClassifierOptions {
  provider: EvalProvider;
  /** A pinned model id, never "latest". */
  model: string;
  /** Where the key is read from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network; defaults to the Node transport. */
  transport?: Transport;
  /** The hard cost ceiling of the run: every request counts against it. */
  ceiling?: CostCeiling;
  /** Replaces the Claude Code CLI (tests). */
  spawnClaude?: SpawnClaude | undefined;
}

/** A thinking model spends part of the answer limit on thinking; the answer itself is four short fields. */
const MAX_TOKENS = 4096;

/**
 * The classifier of a real run: the named provider with the key from the environment (`JOB_RADAR_<PROVIDER>_API_KEY`;
 * Ollama needs none; Anthropic without a key goes through Claude Code with `CLAUDE_CODE_OAUTH_TOKEN`) and a pinned model id. The only place of the eval app that touches the network. Throws
 * `INVALID_OPTION` for a model that is not pinned, and `UNAUTHORIZED` for a missing key, before anything is sent.
 */
export function realMailClassifier({ provider, model, env = process.env, transport = nodeTransport(), ceiling, spawnClaude }: RealMailClassifierOptions): MailClassifier {
  // The registry's check knows no OpenAI; its only provider-specific rule is the tag of an Ollama id.
  const problem = unpinnedModelProblem(provider === "openai" ? "anthropic" : provider, model);
  if (problem !== undefined) throw new JobRadarError("INVALID_OPTION", `--model: ${problem}`);
  const access = evalAccess(provider, env, transport, MAX_TOKENS, spawnClaude);
  if (access === undefined) throw new JobRadarError("UNAUTHORIZED", `${missingCredential(provider)}: a real run needs a credential of the provider in the environment`);
  const guarded = ceiling === undefined ? access.adapter : ceiling.guard(access.adapter, { local: provider === "ollama" });
  return { providerId: provider, model, fake: false, transport: access.transport, providerFor: () => guarded };
}
