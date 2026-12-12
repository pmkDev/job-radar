import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";
import type { RankableJob } from "./hard-filters.js";
import type { ProfileMaster, ProfileVariant } from "./profile.js";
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
   * then come from the fallback rule, so they say where the posting stood in the fused ranking, not how it fits.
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
 */
export function fallbackMatch(rank: number): MatchScore {
  const score = Math.max(0, 100 - 2 * (rank - 1));
  return { score, label: labelOfScore(score), source: "fallback-rule" };
}

/** The reranker: a provider that can do structured output and the pinned model of the reranking task. */
export interface Reranker {
  provider: AiProvider;
  model: string;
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
}

/** Why no reranker ran. */
export type NoRerankerReason = "no-reranker" | "unsupported-provider";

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
 * a failed batch) with the fallback rule. `ranks[i]` is the rank of job `i` that the fallback rule reads. A batch is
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
  const matches = jobs.map((_, index) => fallbackMatch(ranks[index] ?? index + 1));
  const { reranker } = options;
  const none = (reason: NoRerankerReason): RerankOutcome => ({ matches, run: { reranker: false, reason, sent: 0, batches: 0, failedBatches: 0, repairedBatches: 0 } });
  if (reranker === undefined) return none("no-reranker");
  const { provider, model } = reranker;
  if (!provider.capabilities.structuredOutput || !provider.generateStructured) return none("unsupported-provider");

  const window = Math.min(jobs.length, options.top ?? DEFAULT_RERANK_TOP);
  const cachePrefix = buildRerankingPrefix({ variant, ...(options.master === undefined ? {} : { master: options.master }) });
  let usage: AiUsage | undefined;
  let batches = 0;
  let failedBatches = 0;
  let repairedBatches = 0;
  let stopped: JobRadarErrorCode | undefined;
  let start = 0;
  for (const size of batchSizes(window, options.batchSize ?? DEFAULT_RERANK_BATCH_SIZE)) {
    const first = start;
    const indexes = Array.from({ length: size }, (_, offset) => first + offset);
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
      for (const { posting, score, label } of (value as { results: { posting: number; score: number; label: MatchLabel }[] }).results) {
        matches[first + posting - 1] = { score, label, source: "reranker" };
      }
    } catch (error) {
      if (!(error instanceof JobRadarError)) throw error;
      if (STOPPING_CODES.includes(error.code)) stopped = error.code;
      fail(error.code);
    }
  }
  return {
    matches,
    run: { reranker: true, promptVersion: RERANKING_PROMPT_VERSION, model, sent: window, batches, failedBatches, repairedBatches, ...(usage ? { usage } : {}) },
  };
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
