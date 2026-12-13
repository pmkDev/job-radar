import { embed, type AiProvider } from "./ai-provider.js";
import { reportAiCacheHit, type AiTelemetrySink } from "./ai-telemetry.js";
import type { ChunkingOptions } from "./chunking.js";
import { throwIfCancelled } from "./cancellation.js";
import { JobRadarError } from "./errors.js";
import type { VectorStore } from "./vector-store.js";

/**
 * The dense stage's parts that need no posting type: the embedder, the cache keys of vectors and the posting score
 * from its best chunks. `rankJobs` puts them together (see the dense stage there).
 */

/** Turns texts into vectors with one named model. The name is part of every cache key. */
export interface Embedder {
  /** Names the model and anything else that changes the vectors, for example `"embed-small-v2"`. */
  model: string;
  /** One vector per text, in the order of the texts, all of the same length. */
  embed(texts: readonly string[]): Promise<number[][]>;
}

/** An embedder that asks an AI provider's embedding operation; fails with `UNSUPPORTED_CAPABILITY` when the provider has none. */
export function providerEmbedder(provider: AiProvider, model: string): Embedder {
  return { model, embed: async (texts) => (await embed(provider, { model, texts })).vectors };
}

/** How many texts go to the embedder in one call. */
export const EMBED_BATCH_SIZE = 64;

/**
 * A 64-bit hash of a text as 16 hex digits (two FNV-1a lanes over the UTF-16 code units), for cache keys. It is no
 * secret and no defence against an attacker; it tells a changed text from an unchanged one.
 */
export function textHash(text: string): string {
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    low = Math.imul(low ^ unit, 0x01000193) >>> 0;
    high = Math.imul(high ^ unit, 0x85ebca6b) >>> 0;
    high = (high ^ (high >>> 13)) >>> 0;
  }
  return `${high.toString(16).padStart(8, "0")}${low.toString(16).padStart(8, "0")}`;
}

export interface ChunkKeyInput {
  postingId: string;
  /** `textHash` of the text that was chunked, whole. */
  textHash: string;
  /** The embedder's `model`. */
  model: string;
  chunking: ChunkingOptions;
  /** The position of the chunk in the text, from 0. */
  index: number;
}

/**
 * The key of a chunk's vector: posting id, hash of the text, embedding model, chunking and position. Unchanged input
 * gives the same key, so its vector is found again; a changed text, model or chunking gives another key, so it is
 * computed again. The parts are length-prefixed, so no two different inputs run together into one key.
 */
export function chunkVectorKey({ postingId, textHash: hash, model, chunking, index }: ChunkKeyInput): string {
  const part = (value: string): string => `${value.length}:${value}`;
  return ["chunk", part(postingId), hash, part(model), `${chunking.size}/${chunking.overlap}`, String(index)].join("|");
}

/** The key of a query's vector: the hash of the query text and the embedding model. */
export function queryVectorKey(queryText: string, model: string): string {
  return ["query", textHash(queryText), `${model.length}:${model}`].join("|");
}

/** Where the cache hits of the vector store are reported, and under which provider and model the embedding calls are recorded. */
export interface EmbeddingCacheTelemetry {
  sink: AiTelemetrySink;
  /** The id of the provider the embedding task runs on, as its calls are recorded. */
  provider: string;
  /** The model as the provider's calls are recorded (not the embedder's `model`, which also names the provider). */
  model: string;
}

/**
 * The vectors of the texts under the keys: those the store holds are read, the others are embedded in batches and stored.
 * A cancelled `signal` stops before the next batch (`CANCELLED`); what was stored stays. `approve` is asked once, with the
 * texts the store holds no vector for, before the first of them goes to the embedder, and not at all when there are none;
 * when it answers false nothing is embedded and the result says `declined`. With `telemetry`, the vectors the store held
 * are reported as cache hits with zero cost, one record for each request of up to `EMBED_BATCH_SIZE` texts they saved.
 */
export async function vectorsOf(
  store: VectorStore,
  embedder: Embedder,
  items: readonly { key: string; text: string }[],
  signal?: AbortSignal,
  approve?: (pending: readonly string[]) => Promise<boolean>,
  telemetry?: EmbeddingCacheTelemetry,
): Promise<{ vectors: Map<string, readonly number[]>; embedded: number; declined?: true }> {
  const stored = await store.get(items.map(({ key }) => key));
  const vectors = new Map<string, readonly number[]>();
  const missing = new Map<string, string>();
  items.forEach(({ key, text }, position) => {
    const vector = stored[position];
    if (vector === undefined) missing.set(key, text);
    else vectors.set(key, vector);
  });
  const pending = [...missing];
  if (approve !== undefined && pending.length > 0 && !(await approve(pending.map(([, text]) => text)))) return { vectors, embedded: 0, declined: true };
  if (telemetry && vectors.size > 0) {
    const hit = { provider: telemetry.provider, operation: "embeddings", model: telemetry.model, task: "embedding" } as const;
    for (let batch = 0; batch < Math.ceil(vectors.size / EMBED_BATCH_SIZE); batch++) reportAiCacheHit(telemetry.sink, hit);
  }
  for (let start = 0; start < pending.length; start += EMBED_BATCH_SIZE) {
    throwIfCancelled(signal);
    const batch = pending.slice(start, start + EMBED_BATCH_SIZE);
    const result = await embedder.embed(batch.map(([, text]) => text));
    const first = result[0];
    if (result.length !== batch.length || result.some((vector) => vector.length === 0 || vector.length !== first?.length)) {
      throw new JobRadarError("UNEXPECTED_RESPONSE", `The embedding model "${embedder.model}" did not return one non-empty vector of equal length per text`);
    }
    const entries = batch.map(([key], position) => ({ key, vector: result[position] as number[] }));
    await store.put(entries);
    for (const { key, vector } of entries) vectors.set(key, vector);
  }
  return { vectors, embedded: pending.length };
}

/**
 * The score of a posting from its best chunks: the mean of the `best` highest chunk similarities (all of them when
 * the posting has fewer). 0 for a posting without a chunk.
 */
export function scoreFromChunks(chunkScores: readonly number[], best: number): number {
  const top = [...chunkScores].sort((a, z) => z - a).slice(0, best);
  return top.length === 0 ? 0 : top.reduce((sum, score) => sum + score, 0) / top.length;
}

export const DEFAULT_BEST_CHUNKS = 2;

/** Checks `bestChunks`, a whole number of 1 or more. */
export function checkBestChunks(best: number): number {
  if (!Number.isInteger(best) || best < 1) throw new JobRadarError("INVALID_CONFIG", `The number of best chunks must be a whole number of 1 or more, not ${best}`);
  return best;
}
