import { JobRadarError, unpinnedModelProblem, type Transport } from "@job-radar/core";
import { nodeTransport } from "@job-radar/core/node";
import type { CostCeiling } from "./cost-ceiling.js";
import { evalAdapter, keyFromEnvironment, type EvalProvider } from "./eval-provider.js";
import type { ExplanationModel } from "./explanation-eval.js";

export interface RealExplanationModelOptions {
  provider: EvalProvider;
  /** A pinned model id, never "latest". */
  model: string;
  /** Where the key is read from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network; defaults to the Node transport. */
  transport?: Transport;
  /** The hard cost ceiling of the run: every request counts against it. */
  ceiling?: CostCeiling;
}

/** An explanation lists up to a dozen statements with quotes; a thinking model spends part of the limit on thinking. */
const MAX_TOKENS = 8192;

/**
 * The explainer of a real run: the named provider with the key from the environment (`JOB_RADAR_<PROVIDER>_API_KEY`;
 * Ollama needs none) and a pinned model id. Throws `INVALID_OPTION` for a model that is not pinned, and `UNAUTHORIZED`
 * for a missing key, before anything is sent. With a ceiling, a request whose estimate would pass it is not sent.
 */
export function realExplanationModel({ provider, model, env = process.env, transport = nodeTransport(), ceiling }: RealExplanationModelOptions): ExplanationModel {
  const problem = unpinnedModelProblem(provider === "openai" ? "anthropic" : provider, model);
  if (problem !== undefined) throw new JobRadarError("INVALID_OPTION", `--model: ${problem}`);
  const adapter = evalAdapter(provider, keyFromEnvironment(provider, env), transport, MAX_TOKENS);
  const guarded = ceiling === undefined ? adapter : ceiling.guard(adapter, { local: provider === "ollama" });
  return { providerId: provider, model, fake: false, providerFor: () => guarded };
}
