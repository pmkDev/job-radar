import {
  AI_PROVIDERS,
  BROWSER_MODEL,
  browserModelCandidate,
  instrumentAiProvider,
  isBrowserModelPinned,
  JobRadarError,
  providerEmbedder,
  RERANKING_PROMPT_VERSION,
  suggestedAiModel,
  unpinnedModelProblem,
  type AiProvider,
  type AiProviderId,
  type AiTelemetrySink,
  type Embedder,
  type Transport,
} from "@job-radar/core";
import { nodeTransport } from "@job-radar/core/node";
import { costCeiling, type CostCeiling, type PriceOf } from "./cost-ceiling.js";
import type { SpawnClaude } from "./claude-code-provider.js";
import { CLAUDE_CODE_CAVEAT, missingCredential, evalAccess, type EvalProvider } from "./eval-provider.js";
import { nodeEmbedder, type CreateExtractor } from "./node-embedder.js";

/** The environment variables that choose the models of a run; the keys are `JOB_RADAR_<PROVIDER>_API_KEY` (see `KEY_VARIABLES`). */
export const MODEL_VARIABLES = {
  rerankProvider: "JOB_RADAR_EVAL_RERANK_PROVIDER",
  rerankModel: "JOB_RADAR_EVAL_RERANK_MODEL",
  embeddingProvider: "JOB_RADAR_EVAL_EMBEDDING_PROVIDER",
  embeddingModel: "JOB_RADAR_EVAL_EMBEDDING_MODEL",
} as const;

/** The providers that can rerank, and those that can embed; the browser model is embedded in Node with the weights of the app's pin. */
const RERANK_PROVIDERS = ["anthropic", "gemini", "ollama"] as const satisfies readonly EvalProvider[];
const EMBEDDING_PROVIDERS = ["browser", "gemini", "ollama"] as const;

/** The default limit of a run: what the task registry lets one reranking operation cost before it asks. */
export const DEFAULT_COST_CEILING_USD = 1;

/** A thinking model spends part of the answer limit on thinking; the answer is a score and a label per posting. */
const MAX_TOKENS = 4096;

export interface RealModels {
  /** Set when a real reranker was chosen and its key is there; the provider is guarded and instrumented. */
  reranker?: { provider: AiProvider; model: string; providerId: string; transport: "api" | "claude-code" };
  /** Set when a real embedding model was chosen and is usable. */
  embedder?: Embedder & { providerId: string };
  ceiling: CostCeiling;
  /** One line per stage that stays on the fake model, with the reason, for the report. */
  notes: string[];
}

export interface RealModelOptions {
  /** Where the choice and the keys are read from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network; defaults to the Node transport. */
  transport?: Transport;
  /** Replaces the loading of the browser model's weights (tests). */
  createExtractor?: CreateExtractor | undefined;
  /** The most the run may cost, in USD. */
  costLimitUsd: number;
  /** Replaces the Claude Code CLI (tests). */
  spawnClaude?: SpawnClaude | undefined;
  /** Replaces the price table (tests). */
  priceOf?: PriceOf;
  telemetry?: AiTelemetrySink | undefined;
}

function chosen<T extends string>(variable: string, allowed: readonly T[], env: Readonly<Record<string, string | undefined>>): T | undefined {
  const value = env[variable]?.trim() ?? "";
  if (value === "") return undefined;
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new JobRadarError("INVALID_CONFIG", `${variable} must be one of ${allowed.join(", ")}, not "${value}"`);
  return found;
}

function pinnedModel(variable: string, provider: AiProviderId, task: "reranking" | "embedding", env: Readonly<Record<string, string | undefined>>): string {
  const model = env[variable]?.trim() || suggestedAiModel(task, provider);
  if (model === undefined || model === "") throw new JobRadarError("INVALID_CONFIG", `${provider} has no default model for ${task}: set ${variable}`);
  const problem = unpinnedModelProblem(provider, model);
  if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `${variable}: ${problem}`);
  return model;
}

/**
 * The real models of a run, chosen from the environment only: `JOB_RADAR_EVAL_RERANK_PROVIDER` (anthropic, gemini or
 * ollama) and `JOB_RADAR_EVAL_RERANK_MODEL` for the reranker, `JOB_RADAR_EVAL_EMBEDDING_PROVIDER` (browser, gemini or
 * ollama) and `JOB_RADAR_EVAL_EMBEDDING_MODEL` for the embeddings; the models default to the task registry's pins. A
 * hosted provider needs its key in `JOB_RADAR_<PROVIDER>_API_KEY`; the key goes to the adapter only. An Anthropic reranker
 * without a key but with `CLAUDE_CODE_OAUTH_TOKEN` runs through Claude Code headless, and `notes` says that its numbers are
 * not comparable 1:1 with an API run. A stage that is not
 * chosen stays on the fake model; so does one whose key is missing, and `notes` says so. Every request of a real model counts
 * against one cost ceiling. Throws `INVALID_CONFIG` for a choice that cannot be used (an unknown provider, a model that is not pinned).
 */
export function chooseRealModels(options: RealModelOptions): RealModels {
  const env = options.env ?? process.env;
  const transport = options.transport ?? nodeTransport();
  const ceiling = costCeiling({ limitUsd: options.costLimitUsd, ...(options.priceOf === undefined ? {} : { priceOf: options.priceOf }) });
  const notes: string[] = [];
  const result: RealModels = { ceiling, notes };

  const rerankProvider = chosen(MODEL_VARIABLES.rerankProvider, RERANK_PROVIDERS, env);
  if (rerankProvider !== undefined) {
    const model = pinnedModel(MODEL_VARIABLES.rerankModel, rerankProvider, "reranking", env);
    const access = evalAccess(rerankProvider, env, transport, MAX_TOKENS, options.spawnClaude);
    if (access === undefined) notes.push(`reranking: fake model (${missingCredential(rerankProvider)})`);
    else {
      // The ceiling guards the adapter itself, so it sees every answer with the cost the adapter measured, a repair included.
      const guarded = ceiling.guard(access.adapter, { local: AI_PROVIDERS[rerankProvider].local });
      const provider = instrumentAiProvider(guarded, options.telemetry, { task: "reranking", promptVersion: RERANKING_PROMPT_VERSION });
      result.reranker = { provider, model, providerId: rerankProvider, transport: access.transport };
      if (access.transport === "claude-code") notes.push(`reranking: ${CLAUDE_CODE_CAVEAT}`);
    }
  }

  const embeddingProvider = chosen(MODEL_VARIABLES.embeddingProvider, EMBEDDING_PROVIDERS, env);
  if (embeddingProvider === "browser") {
    if (!isBrowserModelPinned()) throw new JobRadarError("INVALID_CONFIG", `The pin of ${BROWSER_MODEL.id} is empty or not a full commit hash; run "npm run pin:browser-model" first`);
    result.embedder = { ...nodeEmbedder(browserModelCandidate(BROWSER_MODEL.id), BROWSER_MODEL.revision, options.createExtractor), providerId: "browser" };
  } else if (embeddingProvider !== undefined) {
    const model = pinnedModel(MODEL_VARIABLES.embeddingModel, embeddingProvider, "embedding", env);
    const access = evalAccess(embeddingProvider, env, transport, MAX_TOKENS);
    if (access === undefined) notes.push(`embeddings: fake model (${missingCredential(embeddingProvider)})`);
    else {
      const guarded = ceiling.guard(access.adapter, { local: AI_PROVIDERS[embeddingProvider].local });
      const adapter = instrumentAiProvider(guarded, options.telemetry, { task: "embedding" });
      result.embedder = { ...providerEmbedder(adapter, model), providerId: embeddingProvider };
    }
  }
  return result;
}
