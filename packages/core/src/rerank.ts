import { throwIfCancelled } from "./cancellation.js";
import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import { noopTelemetrySink, reportAiCacheHit, type AiTelemetrySink } from "./ai-telemetry.js";
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";
import type { RankableJob } from "./hard-filters.js";
import type { ProfileMaster, ProfileVariant } from "./profile.js";
import { cachedRerankOf, rerankCacheKey, rerankTextHash, type CachedRerank, type RerankCache } from "./rerank-cache.js";
import {
  buildRerankingBatchPrompt,
  buildRerankingPrefix,
  labelOfScore,
  MAX_POSTING_CHARS,
  rerankingAnswerProblems,
  rerankingSchema,
  RERANKING_PROMPT_VERSION,
  type MatchLabel,
} from "./prompts/reranking.js";

/** How many postings of the fused ranking go to the reranker, unless `top` says otherwise. */
export const DEFAULT_RERANK_TOP = 100;

/** About how many postings one request holds, unless `batchSize` says otherwise. */
export const DEFAULT_RERANK_BATCH_SIZE = 10;

/** Where a posting's match score came from. */
export type MatchSource = "reranker" | "fallback-rule";

/** How well a posting fits the variant, from the reranker or, without one, from the fused rank. */
export interface MatchScore {
  /** 0 to 100, a whole number. */
  score: number;
  label: MatchLabel;
  source: MatchSource;
  /**
   * Set when the posting went to the reranker but its batch failed: the error code of the failure. Score and label
   * then come from the fallback rule, so they say where the posting stood in the fused ranking, not how it fits. When
   * other postings of the run have reranker scores, the score is capped at the lowest of them (`capFailedScores`), so
   * that a failed posting never shows a higher score than a posting the reranker scored.
   */
  rerankFailed?: JobRadarErrorCode;
}

/**
 * The fallback rule, used for every posting when no reranker runs, for the postings below the top that go to the
 * reranker, and for the postings of a failed batch. It reads the posting's rank (the fused rank; the place in the
 * order the stage received when nothing was fused): the score is 100 for rank 1 and 2 less for every rank after it,
 * down to 0 from rank 51 on; the label follows the score with the bands of the prompt (70 and above strong, 40 to 69
 * partial, below 40 weak). So ranks 1 to 16 are strong, 17 to 31 partial and all others weak. A rank says where a
 * posting stands among the others, not how well it fits, so a result with this rule says so (`RerankRun.reranker`).
 *
 * The scale differs from the reranker's, so a failed batch's postings (flagged `rerankFailed`) are capped by
 * `capFailedScores` when others of the run have reranker scores.
 */
export function fallbackMatch(rank: number): MatchScore {
  const score = Math.max(0, 100 - 2 * (rank - 1));
  return { score, label: labelOfScore(score), source: "fallback-rule" };
}

/**
 * The rule for a failed batch among reranker scores. A rank score is on another scale than a reranker score, so a
 * failed posting could outrank postings the reranker scored. Every failed posting of the top is therefore capped at
 * the lowest reranker score of the top (its label follows the capped score), and `compareReranked` orders it after
 * every reranker-scored posting, the failed ones among themselves by their fused rank. Without any reranker score
 * (every batch failed) the rank scores stay: they are on one scale and order the postings as the fused ranking does.
 * Postings below the top are not part of this; they follow the top unchanged.
 */
function capFailedScores(matches: MatchScore[], window: number): void {
  let lowest: number | undefined;
  for (let index = 0; index < window; index++) {
    const match = matches[index] as MatchScore;
    if (match.source === "reranker" && (lowest === undefined || match.score < lowest)) lowest = match.score;
  }
  if (lowest === undefined) return;
  for (let index = 0; index < window; index++) {
    const match = matches[index] as MatchScore;
    if (match.rerankFailed !== undefined && match.score > lowest) matches[index] = { ...match, score: lowest, label: labelOfScore(lowest) };
  }
}

/**
 * Orders two postings of the reranked top: reranker-scored postings first by score, then the postings of failed
 * batches by their (capped) score, which keeps the fused order among them; equal scores keep the order they came in
 * (the caller sorts stably by index as the last key).
 */
export function compareReranked(a: MatchScore, z: MatchScore): number {
  const failed = (match: MatchScore): number => (match.rerankFailed === undefined ? 0 : 1);
  return failed(a) - failed(z) || z.score - a.score;
}

/** The reranker: a provider that can do structured output and the pinned model of the reranking task. */
export interface Reranker {
  provider: AiProvider;
  model: string;
}

/** Where results are kept between runs, and the profile version they are kept for. */
export interface RerankCacheOptions {
  store: RerankCache;
  /** The profile's `profileVersion`; a raised version scores every posting again. */
  profileVersion: number;
}

export interface RerankOptions {
  /** Without it (task switched off or no provider) no posting is reranked and every score follows the fallback rule. */
  reranker?: Reranker;
  /** The master profile the variant's fact ids refer to; without it the profile in the prompt holds the variant's goals only. */
  master?: ProfileMaster;
  /** How many postings of the fused ranking are reranked, a whole number of 1 or more; `DEFAULT_RERANK_TOP` (100) by default. */
  top?: number;
  /** About how many postings one request holds, a whole number of 1 or more; `DEFAULT_RERANK_BATCH_SIZE` (10) by default. */
  batchSize?: number;
  /**
   * Keeps the results per posting, text, profile version, variant, prompt version and model. A later run sends only the
   * postings it holds no result for. The cache is an optimisation: when it fails, the run goes on as if it held nothing.
   */
  cache?: RerankCacheOptions;
  /**
   * Receives a record, marked as a cache hit with zero cost, for each request that cached results made unnecessary
   * (the cached postings counted in batches of `batchSize`). The requests that are sent are recorded by the
   * instrumented provider, not here. Without it nothing is recorded.
   */
  telemetry?: AiTelemetrySink;
  /**
   * The user declined the cost estimate: nothing is sent and nothing is read from the cache, so every score follows the
   * fallback rule, and the run says so (`reason: "declined"`).
   */
  declined?: boolean;
  /**
   * Asked once, after the cache was read and before the first request, with the postings of the top that need a request
   * (the ones the cache holds no result for), when a reranker would send at least one request. Resolving false is the
   * same as `declined`: nothing is sent, and every score follows the fallback rule. The caller shows the estimate
   * (`planRerankRun`) here. A rejection fails the run with that error.
   */
  approve?: (jobs: readonly RankableJob[]) => Promise<boolean>;
  /** Aborting it stops the run before the next request with `CANCELLED`; the results of the batches that finished are in the cache already. */
  signal?: AbortSignal;
}

/** Why no reranker ran: none is set up, its provider cannot do the task, or the user declined the cost estimate. */
export type NoRerankerReason = "no-reranker" | "unsupported-provider" | "declined";

/** What the reranking stage did in one run; part of the run record. */
export interface RerankRun {
  /** False when no reranker ran: every score follows the fallback rule. */
  reranker: boolean;
  /** Set when `reranker` is false. */
  reason?: NoRerankerReason;
  /** The prompt version and the model, when a reranker ran. */
  promptVersion?: string;
  model?: string;
  /** How many postings were sent to the reranker, how many requests that took, and how many of those failed or needed a repair. */
  sent: number;
  /** How many postings of the top took their result from the cache and were not sent; 0 without a cache. */
  cached: number;
  /** True when the cache failed to read or to write during the run. */
  cacheFailed?: true;
  batches: number;
  failedBatches: number;
  repairedBatches: number;
  /** The tokens of every answer that reached the provider, when it reports them. */
  usage?: AiUsage;
}

export interface RerankOutcome {
  /** One entry per input job, in the order of the input. */
  matches: MatchScore[];
  run: RerankRun;
}

/** An error that every other batch would meet too: the key is refused or the provider cannot do the task. */
const STOPPING_CODES: readonly JobRadarErrorCode[] = ["UNAUTHORIZED", "UNSUPPORTED_CAPABILITY"];

function wholeNumberOfOneOrMore(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) throw new JobRadarError("INVALID_CONFIG", `The ${name} must be a whole number of 1 or more, not ${value}`);
  return value;
}

/** Checks the options of the reranking stage; throws `INVALID_CONFIG`. */
export function checkRerankOptions(options: RerankOptions): void {
  wholeNumberOfOneOrMore("number of postings to rerank", options.top ?? DEFAULT_RERANK_TOP);
  wholeNumberOfOneOrMore("batch size", options.batchSize ?? DEFAULT_RERANK_BATCH_SIZE);
}

/** The sizes of the batches: as equal as possible and none above the batch size (25 postings with a batch size of 10 make 9, 8 and 8, not 10, 10 and 5). */
function batchSizes(count: number, batchSize: number): number[] {
  const batches = Math.ceil(count / batchSize);
  return Array.from({ length: batches }, (_, index) => Math.floor(count / batches) + (index < count % batches ? 1 : 0));
}

/**
 * Scores the first `top` jobs with the reranker in batches of about `batchSize`, and every other job (and every job of
 * a failed batch) with the fallback rule; the scores of a failed batch are capped below the reranker's (`capFailedScores`). `ranks[i]` is the rank of job `i` that the fallback rule reads. A batch is
 * sent as one structured request: the instructions and the profile are the cacheable prefix, the postings the prompt.
 * An invalid answer gets one repair attempt; a batch that still fails, or fails for another reason of the provider,
 * keeps its fallback scores and is flagged with the error code (`rerankFailed`), and the run goes on. The batches are
 * sent one after the other, so that the prefix is in the provider's cache from the second request on. A refused key
 * stops the run's requests: the remaining batches are flagged with the same code without being sent.
 *
 * Nothing of a posting or the profile appears in an error.
 */
export async function rerankJobs(jobs: readonly RankableJob[], ranks: readonly number[], variant: ProfileVariant, options: RerankOptions): Promise<RerankOutcome> {
  checkRerankOptions(options);
  const fallbacks = (): MatchScore[] => jobs.map((_, index) => fallbackMatch(ranks[index] ?? index + 1));
  const matches = fallbacks();
  const { reranker } = options;
  const none = (reason: NoRerankerReason): RerankOutcome => ({ matches: fallbacks(), run: { reranker: false, reason, sent: 0, cached: 0, batches: 0, failedBatches: 0, repairedBatches: 0 } });
  if (reranker === undefined) return none("no-reranker");
  if (options.declined) return none("declined");
  const { provider, model } = reranker;
  if (!provider.capabilities.structuredOutput || !provider.generateStructured) return none("unsupported-provider");

  const window = Math.min(jobs.length, options.top ?? DEFAULT_RERANK_TOP);
  const lookup = await lookUpCached(jobs, window, variant, model, options.cache);
  let cacheFailed = lookup.failed;
  // The postings of the top that need a request, in the order of the ranking; the cached ones have their result already.
  const pending: number[] = [];
  for (let index = 0; index < window; index++) {
    const result = lookup.found[index];
    if (result === undefined) pending.push(index);
    else matches[index] = { score: result.score, label: result.label, source: "reranker" };
  }
  const cachedCount = window - pending.length;
  if (options.approve !== undefined && pending.length > 0) {
    throwIfCancelled(options.signal);
    if (!(await options.approve(pending.map((index) => jobs[index] as RankableJob)))) return none("declined");
  }
  const hit = { provider: provider.id, operation: "structured", model, task: "reranking", promptVersion: RERANKING_PROMPT_VERSION } as const;
  batchSizes(cachedCount, options.batchSize ?? DEFAULT_RERANK_BATCH_SIZE).forEach(() => reportAiCacheHit(options.telemetry ?? noopTelemetrySink, hit));
  const cachePrefix = buildRerankingPrefix({ variant, ...(options.master === undefined ? {} : { master: options.master }) });
  let usage: AiUsage | undefined;
  let batches = 0;
  let failedBatches = 0;
  let repairedBatches = 0;
  let stopped: JobRadarErrorCode | undefined;
  let start = 0;
  for (const size of batchSizes(pending.length, options.batchSize ?? DEFAULT_RERANK_BATCH_SIZE)) {
    throwIfCancelled(options.signal);
    const indexes = pending.slice(start, start + size);
    start += size;
    batches += 1;
    const fail = (code: JobRadarErrorCode): void => {
      failedBatches += 1;
      for (const index of indexes) matches[index] = { ...(matches[index] as MatchScore), rerankFailed: code };
    };
    if (stopped !== undefined) {
      fail(stopped);
      continue;
    }
    try {
      const request = { model, cachePrefix, prompt: buildRerankingBatchPrompt(indexes.map((index) => jobs[index] as RankableJob)), schema: rerankingSchema(size) };
      const { value, repaired } = await generateStructuredObserved(
        provider,
        request,
        ({ answer }) => {
          if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
        },
        (answer) => rerankingAnswerProblems(answer, size),
      );
      if (repaired) repairedBatches += 1;
      const fresh: { key: string; result: CachedRerank }[] = [];
      for (const { posting, score, label } of (value as { results: { posting: number; score: number; label: MatchLabel }[] }).results) {
        const index = indexes[posting - 1] as number;
        matches[index] = { score, label, source: "reranker" };
        if (lookup.keys[index] !== undefined) fresh.push({ key: lookup.keys[index] as string, result: { score, label } });
      }
      if (options.cache && fresh.length > 0) {
        try {
          await options.cache.store.put(fresh);
        } catch {
          cacheFailed = true;
        }
      }
    } catch (error) {
      if (!(error instanceof JobRadarError)) throw error;
      if (STOPPING_CODES.includes(error.code)) stopped = error.code;
      fail(error.code);
    }
  }
  capFailedScores(matches, window);
  return {
    matches,
    run: {
      reranker: true,
      promptVersion: RERANKING_PROMPT_VERSION,
      model,
      sent: pending.length,
      cached: window - pending.length,
      batches,
      failedBatches,
      repairedBatches,
      ...(usage ? { usage } : {}),
      ...(cacheFailed ? { cacheFailed: true as const } : {}),
    },
  };
}

/** The cache keys of the first `window` jobs and the results the cache holds for them; `failed` when the cache could not be read, which then holds nothing. */
async function lookUpCached(
  jobs: readonly RankableJob[],
  window: number,
  variant: ProfileVariant,
  model: string,
  cache: RerankCacheOptions | undefined,
): Promise<{ keys: (string | undefined)[]; found: (CachedRerank | undefined)[]; failed: boolean }> {
  if (cache === undefined) return { keys: [], found: [], failed: false };
  const keys = jobs
    .slice(0, window)
    .map((job) => rerankCacheKey({ postingId: job.id, textHash: rerankTextHash(job), profileVersion: cache.profileVersion, variantId: variant.id, promptVersion: RERANKING_PROMPT_VERSION, model }));
  try {
    // A stored value that is no usable result is as good as none.
    const found = (await cache.store.get(keys)).map((value) => cachedRerankOf(value));
    return { keys, found, failed: false };
  } catch {
    return { keys, found: [], failed: true };
  }
}

/** Characters of one posting's listing fields in the prompt, besides its text. */
const LISTING_CHARS = 300;
/** Characters the schema and the answer of one posting take. */
const SCHEMA_CHARS = 600;
const ANSWER_CHARS_PER_POSTING = 50;

/**
 * Plans the reranking of `postings` postings for the cost guard: how many requests, and an upper bound of what each
 * sends (the profile prefix and a full batch of postings at their longest) and receives. The caller asks the user
 * when the plan needs confirmation, and does not call `rerankJobs` when the task is switched off.
 *
 * Prompt caching is not counted: every request is priced with the full profile prefix. That is the safe bound, and
 * it is exact when the prefix is not cached. Anthropic caches a prefix only from a minimum length on (1,024 tokens
 * and more, depending on the model); a shorter prefix is sent in full every time without any error, and the profile
 * prefix of one variant (the instructions, the goals and a few facts) can stay below that. Where the prefix is cached,
 * the real cost of requests two and on is lower than the estimate.
 */
export function planReranking(setting: AiTaskSetting, postings: number, variant: ProfileVariant, options: Pick<RerankOptions, "master" | "top" | "batchSize"> = {}): BulkOperationPlan {
  checkRerankOptions(options);
  const batchSize = options.batchSize ?? DEFAULT_RERANK_BATCH_SIZE;
  const window = Math.min(Math.max(0, Math.floor(postings)), options.top ?? DEFAULT_RERANK_TOP);
  const sizes = batchSizes(window, batchSize);
  const largest = Math.max(0, ...sizes);
  const prefix = buildRerankingPrefix({ variant, ...(options.master === undefined ? {} : { master: options.master }) });
  return planBulkOperation(setting, {
    task: "reranking",
    calls: sizes.length,
    inputCharsPerCall: prefix.length + SCHEMA_CHARS + largest * (MAX_POSTING_CHARS + LISTING_CHARS),
    outputCharsPerCall: largest * ANSWER_CHARS_PER_POSTING + 30,
  });
}

/** A reranking plan for the postings that still need a request, with how many the cache already holds. */
export interface RerankRunPlan {
  plan: BulkOperationPlan;
  /** How many postings of the top the cache holds a result for; they cost nothing and are not part of the estimate. */
  cached: number;
  /** How many postings of the top the estimate covers: the ones without a cached result. */
  uncached: number;
}

/**
 * Plans one run of `rerankJobs` for the cost guard: the same as `planReranking`, but for the postings of the top that
 * the cache holds no result for. A run whose postings are all cached makes no request and costs nothing. A cache that
 * cannot be read counts as empty, so the estimate stays an upper bound. The model of the cache keys is the one of
 * `options.reranker`, or the task setting's model when there is none. The caller asks the user when the plan needs
 * confirmation; a declined run goes to `rerankJobs` with `declined: true`.
 */
export async function planRerankRun(setting: AiTaskSetting, jobs: readonly RankableJob[], variant: ProfileVariant, options: RerankOptions = {}): Promise<RerankRunPlan> {
  checkRerankOptions(options);
  const window = Math.min(jobs.length, options.top ?? DEFAULT_RERANK_TOP);
  const { found } = await lookUpCached(jobs, window, variant, options.reranker?.model ?? setting.model, options.cache);
  const cached = found.filter((result) => result !== undefined).length;
  const uncached = window - cached;
  return { plan: planReranking(setting, uncached, variant, options), cached, uncached };
}
