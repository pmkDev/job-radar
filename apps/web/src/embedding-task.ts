import { type AiCallContext, AI_PROVIDERS, JobRadarError, providerEmbedder, type AiProvider, type AiTaskSetting, type Embedder } from "@job-radar/core";
import type { AiKeyProvider } from "./ai-keys.js";
import type { BrowserModel } from "./browser-embedder.js";
import { AI_CALLS } from "./ai-calls.js";

/**
 * The embedder the AI task settings name for the embedding task, for the dense stage. Undefined when the task is
 * switched off or runs on the embedding model in the page (`browser`), which is no provider adapter. Fails with
 * `INVALID_CONFIG` when the provider the task names has no key or endpoint in this visit, and with
 * `UNSUPPORTED_CAPABILITY` when its adapter declares no embeddings (the settings do not offer such a provider, but a
 * stored or imported setting could name one).
 *
 * The embedder's `model` is the provider and the model together, so changing either one gives other cache keys and the
 * vectors are computed again; changing nothing finds the stored vectors.
 */
export function embeddingTaskEmbedder(setting: AiTaskSetting, providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined): Embedder | undefined {
  if (!setting.enabled || setting.provider === "browser") return undefined;
  const label = AI_PROVIDERS[setting.provider].label;
  const provider = providerFor(setting.provider, AI_CALLS.embedding);
  if (!provider) throw new JobRadarError("INVALID_CONFIG", `${label} is not set up in this visit, which the embedding task needs`);
  if (!provider.capabilities.embeddings) throw new JobRadarError("UNSUPPORTED_CAPABILITY", `${label} has no embeddings, which the embedding task needs`);
  return { ...providerEmbedder(provider, setting.model), model: `${setting.provider}/${setting.model}` };
}

/**
 * The embedder of the embedding task for the explanation's similarity stage, the same setting that matching uses, or
 * undefined when the stage cannot run now: the task is off, the provider is not set up in this visit or has no embeddings,
 * or the page model is not ready (an explanation never starts its download or waits for it). The explanation is made
 * without the stage then, and its undecided statements stay unmarked.
 */
export function similarityEmbedder(setting: AiTaskSetting, providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined, browserModel: BrowserModel | undefined): Embedder | undefined {
  if (!setting.enabled) return undefined;
  if (setting.provider === "browser") return browserModel?.state().status === "ready" ? browserModel.embedder() : undefined;
  try {
    return embeddingTaskEmbedder(setting, providerFor);
  } catch {
    return undefined;
  }
}
