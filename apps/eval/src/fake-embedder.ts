import { tokenize, type Embedder } from "@job-radar/core";

/** Dimensions of the hashed vectors. */
const DIMENSIONS = 256;

/** The name of the fake model; a change of its vectors changes the name, so that cached vectors are not reused. */
export const FAKE_EMBEDDING_MODEL = "fake-hashing-v1";

/** FNV-1a over the UTF-16 code units, enough to spread tokens over the dimensions. */
function bucketOf(token: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < token.length; index++) hash = Math.imul(hash ^ token.charCodeAt(index), 0x01000193) >>> 0;
  return hash % DIMENSIONS;
}

/**
 * A fake embedding model for the runner until real providers are wired in: no network and no cost. It counts the
 * tokens of a text (the core's tokenizer) into hashed buckets, so texts that share words get similar vectors. It
 * measures the dense stage's chunking, cache and scoring, not what a real embedding model would find.
 */
export function fakeHashingEmbedder(): Embedder {
  return {
    model: FAKE_EMBEDDING_MODEL,
    async embed(texts) {
      return texts.map((text) => {
        const vector = new Array<number>(DIMENSIONS).fill(0);
        for (const token of tokenize(text)) vector[bucketOf(token)] = (vector[bucketOf(token)] ?? 0) + 1;
        return vector;
      });
    },
  };
}
