import { tokenize, type Embedder } from "@job-radar/core";

/** Dimensions of the hashed vectors. */
const DIMENSIONS = 256;

/** The name of the fake model; a change of its vectors changes the name, so that cached vectors are not reused. */
export const FAKE_EMBEDDING_MODEL = "fake-hashing-v1";

/** FNV-1a over the UTF-16 code units, enough to spread tokens over the dimensions. */
function bucketOf(token: string, dimensions: number, seed: number): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < token.length; index++) hash = Math.imul(hash ^ token.charCodeAt(index), 0x01000193) >>> 0;
  return hash % dimensions;
}

/**
 * A fake embedding model for the runner until real providers are wired in: no network and no cost. It counts the
 * tokens of a text (the core's tokenizer) into hashed buckets, so texts that share words get similar vectors. It
 * measures the dense stage's chunking, cache and scoring, not what a real embedding model would find.
 */
export function fakeHashingEmbedder(variant: FakeHashingVariant = {}): Embedder {
  const dimensions = variant.dimensions ?? DIMENSIONS;
  const seed = variant.seed ?? 0;
  return {
    model: variant.model ?? FAKE_EMBEDDING_MODEL,
    async embed(texts) {
      return texts.map((text) => {
        const vector = new Array<number>(dimensions).fill(0);
        for (const token of tokenize(text)) {
          const bucket = bucketOf(token, dimensions, seed);
          vector[bucket] = (vector[bucket] ?? 0) + 1;
        }
        return vector;
      });
    },
  };
}

/** Another fake model: its own name, vector length and hash seed, so that two fakes rank differently and a comparison has something to compare. */
export interface FakeHashingVariant {
  model?: string;
  dimensions?: number;
  seed?: number;
}
