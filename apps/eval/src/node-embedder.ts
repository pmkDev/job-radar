import { join } from "node:path";
import { JobRadarError, type BrowserModelCandidate, type Embedder } from "@job-radar/core";

/** What the runner needs of the model: texts in, one vector per text out (the shape of a transformers.js feature extractor). */
export type FeatureExtractor = (texts: string[], options: { pooling: "mean"; normalize: true }) => Promise<{ tolist(): unknown }>;

/** Loads the model of a candidate at a commit. Replaced by a fake in tests, so that no weights are needed. */
export type CreateExtractor = (candidate: BrowserModelCandidate, revision: string) => Promise<FeatureExtractor>;

/** Where the weights of a hand run are kept: inside `.job-radar/`, which git ignores. */
export const MODEL_CACHE_DIRECTORY = join(".job-radar", "models");

/** Texts per run of the model, as in the app's worker: a batch of long postings at once needs a lot of memory. */
const BATCH_SIZE = 8;

/**
 * Loads the model with transformers.js in Node (weights from the model host at the commit, kept in `.job-radar/models`).
 * Downloads the weights on the first call: this runs only when the comparison is started by hand, never in CI. The
 * runtime is imported here, so nothing else in the runner loads it.
 */
export const createTransformersExtractor: CreateExtractor = async (candidate, revision) => {
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = MODEL_CACHE_DIRECTORY;
  // The same quantisation the app runs (`q8`), so that the measurement says something about the app.
  const extractor = await pipeline("feature-extraction", candidate.id, { revision, dtype: "q8" });
  return (texts, options) => extractor(texts, options);
};

/** The name of an embedding model in cache keys and run records: model id and the first 12 digits of the commit, as the app names it. */
export const embeddingModelName = (id: string, revision: string): string => `browser/${id}@${revision.slice(0, 12)}`;

function asVectors(value: unknown, expected: number): number[][] {
  const valid =
    Array.isArray(value) &&
    value.length === expected &&
    value.every((row: unknown) => Array.isArray(row) && row.length > 0 && row.every((entry: unknown) => typeof entry === "number" && Number.isFinite(entry)));
  if (!valid) throw new JobRadarError("UNEXPECTED_RESPONSE", "The embedding model did not return one vector of finite numbers per text");
  return value as number[][];
}

/**
 * The embedder of a candidate model at a commit, for the eval runner in Node. Every text gets the candidate's text prefix,
 * as in the app, and the vectors are mean-pooled and normalised. The model is loaded on the first `embed`.
 */
export function nodeEmbedder(candidate: BrowserModelCandidate, revision: string, createExtractor: CreateExtractor = createTransformersExtractor): Embedder {
  let extractor: Promise<FeatureExtractor> | undefined;
  return {
    model: embeddingModelName(candidate.id, revision),
    async embed(texts) {
      extractor ??= createExtractor(candidate, revision);
      const run = await extractor;
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += BATCH_SIZE) {
        const batch = texts.slice(start, start + BATCH_SIZE).map((text) => `${candidate.textPrefix}${text}`);
        const output = await run(batch, { pooling: "mean", normalize: true });
        vectors.push(...asVectors(output.tolist(), batch.length));
      }
      return vectors;
    },
  };
}
