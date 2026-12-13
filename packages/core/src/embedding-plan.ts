import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { EMBED_BATCH_SIZE } from "./dense.js";

/**
 * Plans the embedding calls of one dense stage for the cost guard: the texts the vector store holds no vector for go to
 * the embedder in batches of `EMBED_BATCH_SIZE`. The estimate is an upper bound: every call is priced as if it carried
 * the longest texts. A model that runs on this machine (the browser model, Ollama) costs nothing and is within the limit;
 * a model without a known price needs confirmation. Use it as the `approve` of the dense options: ask the user when the
 * plan needs confirmation and answer false when they decline.
 */
export function planEmbedding(setting: AiTaskSetting, texts: readonly string[]): BulkOperationPlan {
  const lengths = texts.map((text) => text.length).sort((a, z) => z - a);
  return planBulkOperation(setting, {
    task: "embedding",
    calls: Math.ceil(lengths.length / EMBED_BATCH_SIZE),
    inputCharsPerCall: lengths.slice(0, EMBED_BATCH_SIZE).reduce((sum, length) => sum + length, 0),
    outputCharsPerCall: 0,
  });
}
