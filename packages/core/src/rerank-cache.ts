import { textHash } from "./dense.js";
import type { RankableJob } from "./hard-filters.js";
import { buildRerankingBatchPrompt, labelOfScore, type MatchLabel } from "./prompts/reranking.js";

/** What the reranker said about one posting; the part of a match that is worth keeping between runs. */
export interface CachedRerank {
  /** 0 to 100, a whole number. */
  score: number;
  label: MatchLabel;
}

export interface RerankCacheKeyInput {
  postingId: string;
  /** `rerankTextHash` of the posting: what the reranker sees of it. */
  textHash: string;
  /** The profile's version, raised on every change of the profile. */
  profileVersion: number;
  /** The id of the role variant the posting was scored for. */
  variantId: string;
  /** `RERANKING_PROMPT_VERSION` at the time of the request. */
  promptVersion: string;
  /** The model that scored the posting. */
  model: string;
}

/**
 * The key of a cached rerank result: posting, text hash, profile version, variant, prompt version and model. Unchanged
 * input gives the same key, so the result is found again and the posting is not sent; a change of any part gives
 * another key, so the posting is scored again. The parts are length-prefixed, so no two different inputs run together
 * into one key.
 */
export function rerankCacheKey({ postingId, textHash: hash, profileVersion, variantId, promptVersion, model }: RerankCacheKeyInput): string {
  const part = (value: string): string => `${value.length}:${value}`;
  return ["rerank", part(postingId), hash, String(profileVersion), part(variantId), part(promptVersion), part(model)].join("|");
}

/** The hash of what the reranker sees of a posting (its listing fields and the start of its text), so a posting whose text changes is scored again. */
export function rerankTextHash(job: RankableJob): string {
  return textHash(buildRerankingBatchPrompt([job]));
}

/** The result a stored value holds, or `undefined` when the value is no usable result (a damaged or an old entry). */
export function cachedRerankOf(value: unknown): CachedRerank | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { score, label } = value as { score?: unknown; label?: unknown };
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 100) return undefined;
  return label === labelOfScore(score) ? { score, label: labelOfScore(score) } : undefined;
}

/**
 * Where the reranking stage keeps results between runs, so that an unchanged posting is never sent twice. The
 * in-memory cache is `memoryRerankCache`; a persistent cache implements the same interface. A cache may fail; the
 * reranking stage then carries on as if it held nothing.
 */
export interface RerankCache {
  /** The cached result of each key, in the order of the keys; `undefined` for a key the cache does not hold. */
  get(keys: readonly string[]): Promise<(CachedRerank | undefined)[]>;
  /** Keeps the results; an entry under a key the cache already holds replaces it. */
  put(entries: readonly { key: string; result: CachedRerank }[]): Promise<void>;
}

/** A rerank cache in memory, gone with the page or the process. */
export function memoryRerankCache(): RerankCache {
  const entries = new Map<string, CachedRerank>();
  return {
    async get(keys) {
      return keys.map((key) => entries.get(key));
    },
    async put(items) {
      for (const { key, result } of items) entries.set(key, { score: result.score, label: result.label });
    },
  };
}
