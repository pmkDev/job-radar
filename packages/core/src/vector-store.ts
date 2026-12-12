import { JobRadarError } from "./errors.js";

/** A vector kept under a key; the key says what the vector stands for (see `chunkVectorKey`). */
export interface VectorEntry {
  key: string;
  vector: readonly number[];
}

/** One search hit: the key of an entry and its cosine similarity to the query, from -1 to 1. */
export interface VectorHit {
  key: string;
  score: number;
}

export interface VectorSearch {
  /** Only these keys are searched; a key the store does not hold is skipped. */
  among: readonly string[];
  /** How many hits at most; a whole number of 1 or more. All hits when left out. */
  limit?: number;
}

/**
 * Where the dense stage keeps vectors, so that an unchanged text is never embedded twice. The in-memory store is
 * `memoryVectorStore`; a persistent store implements the same interface. A store may fail; the dense stage then fails.
 */
export interface VectorStore {
  /** The stored vector of each key, in the order of the keys; `undefined` for a key the store does not hold. */
  get(keys: readonly string[]): Promise<(readonly number[] | undefined)[]>;
  /** Keeps the vectors; an entry under a key the store already holds replaces it. */
  put(entries: readonly VectorEntry[]): Promise<void>;
  /** Removes the vectors under the keys; a key the store does not hold is ignored. */
  delete(keys: readonly string[]): Promise<void>;
  /** The hits among the given keys, best first; equal scores are ordered by key, so the result is deterministic. */
  search(query: readonly number[], search: VectorSearch): Promise<VectorHit[]>;
}

/**
 * The cosine similarity of two vectors of equal length, from -1 to 1. A vector with no length (all zeros) has no
 * direction, so its similarity to anything is 0. Throws `INVALID_CONFIG` for vectors of different lengths.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new JobRadarError("INVALID_CONFIG", `Cannot compare vectors of different lengths (${a.length} and ${b.length}); was the embedding model changed?`);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    const x = a[index] as number;
    const y = b[index] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * The hits of a brute-force search: the cosine similarity of the query to every given entry, best first, equal scores
 * ordered by key; `limit` hits at most. For stores that read the entries themselves and leave the ranking to this function.
 * Throws `INVALID_CONFIG` for a limit that is not a whole number of 1 or more.
 */
export function nearestVectors(query: readonly number[], entries: Iterable<VectorEntry>, limit?: number): VectorHit[] {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new JobRadarError("INVALID_CONFIG", `The search limit must be a whole number of 1 or more, not ${limit}`);
  const hits: VectorHit[] = [];
  for (const { key, vector } of entries) hits.push({ key, score: cosineSimilarity(query, vector) });
  hits.sort((a, z) => z.score - a.score || (a.key < z.key ? -1 : a.key > z.key ? 1 : 0));
  return limit === undefined ? hits : hits.slice(0, limit);
}

/** Brute-force search in memory: every searched entry is compared with the query. Enough for the few thousand chunks of a radar run. */
export function memoryVectorStore(): VectorStore {
  const entries = new Map<string, readonly number[]>();
  return {
    async get(keys) {
      return keys.map((key) => entries.get(key));
    },
    async put(added) {
      for (const { key, vector } of added) entries.set(key, [...vector]);
    },
    async delete(removed) {
      for (const key of removed) entries.delete(key);
    },
    async search(query, { among, limit }) {
      const found: VectorEntry[] = [];
      for (const key of new Set(among)) {
        const vector = entries.get(key);
        if (vector !== undefined) found.push({ key, vector });
      }
      return nearestVectors(query, found, limit);
    },
  };
}
