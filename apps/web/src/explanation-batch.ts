import { planExplanation, storedExplanation, type AiTaskSetting, type BulkCostEstimate, type BulkOperationPlan, type ExplanationStore, type ProfileMaster, type ProfileVariant } from "@job-radar/core";

/** The part of a posting the batch needs: its id for the store key, and what the prompt shows of it. */
export interface BatchPosting {
  id: string;
  title: string;
  company: string;
}

/** One call the batch would make: a posting, a role variant, and the posting's text the explanation runs on. */
export interface BatchPair {
  posting: BatchPosting;
  variant: ProfileVariant;
  text: string;
}

/** A posting (text not loadable) or a pair (provider error) the batch could not explain, with the reason; `variantId` is absent for a posting. */
export interface BatchFailure {
  postingId: string;
  variantId?: string;
  title: string;
  reason: string;
}

/** A pair that already has a valid stored explanation: it is not sent again, and its score is known. */
export interface StoredPair {
  postingId: string;
  variantId: string;
  score: number;
}

export interface BatchPlan {
  /** The pairs that need a call, in posting order and, within a posting, in variant order. */
  pairs: BatchPair[];
  /** Pairs already stored: skipped and not counted in the estimate. */
  stored: StoredPair[];
  /** Postings whose text could not be loaded; none of their pairs is planned. */
  failures: BatchFailure[];
  /** One plan for all calls of `pairs`; undefined when there is nothing to call. */
  cost: BulkOperationPlan | undefined;
}

export interface BatchPlanInput {
  postings: readonly BatchPosting[];
  variants: readonly ProfileVariant[];
  master: ProfileMaster;
  setting: AiTaskSetting;
  uiLanguage: string;
  store: ExplanationStore | undefined;
  profileVersion: number;
  /** Loads the full text of a posting (what the detail page loads). */
  loadText: (id: string) => Promise<string>;
  /** Stops the planning before the next text is loaded; the plan returned then is incomplete and must be discarded. */
  signal?: AbortSignal | undefined;
}

/** Same tolerance as the core's cost guard for float rounding when comparing against the limit. */
const COST_EPSILON_USD = 1e-9;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The plans of single calls as one plan: the calls and the cost add up, and the sum is compared with the limit of the task. */
function combinedPlan(setting: AiTaskSetting, plans: readonly BulkOperationPlan[]): BulkOperationPlan {
  const first = plans[0];
  if (first === undefined) throw new Error("No plan to combine");
  const disabled = plans.find((plan) => plan.status === "disabled");
  if (disabled) return disabled;
  const estimates = plans.flatMap((plan) => (plan.status === "disabled" ? [] : [plan.estimate]));
  const priced = estimates.every(({ costUsd }) => costUsd !== undefined);
  const estimate: BulkCostEstimate = {
    model: setting.model,
    calls: estimates.reduce((sum, { calls }) => sum + calls, 0),
    tokens: { inputTokens: estimates.reduce((sum, { tokens }) => sum + tokens.inputTokens, 0), outputTokens: estimates.reduce((sum, { tokens }) => sum + tokens.outputTokens, 0) },
    searches: 0,
    priceTableVersion: estimates[0]?.priceTableVersion ?? "",
    ...(priced ? { costUsd: estimates.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0) } : {}),
  };
  const base = { task: first.task, limitUsd: setting.costLimitUsd };
  if (!Number.isFinite(setting.costLimitUsd)) return { ...base, status: "needs-confirmation", estimate, reason: "The cost limit of this task is not a valid number" };
  if (estimate.costUsd === undefined) return { ...base, status: "needs-confirmation", estimate, reason: `The price of "${setting.model}" is unknown` };
  if (estimate.costUsd > setting.costLimitUsd + COST_EPSILON_USD) return { ...base, status: "needs-confirmation", estimate, reason: "The estimated cost is above the limit of this task" };
  return { ...base, status: "within-limit", estimate };
}

/**
 * Plans a batch before anything is sent: loads the text of each posting (a posting whose text cannot be loaded is listed
 * and left out), looks up which pairs already have a valid stored explanation (skipped, not counted), and estimates the
 * remaining calls like single explanations, as one plan whose sum is compared with the task's limit. Makes no provider
 * call. Fails with the error of `planExplanation` (an invalid UI language) before any text is loaded. When `signal` is
 * aborted, it stops before the next text and returns what it has so far, which the caller discards.
 */
export async function planExplanationBatch({ postings, variants, master, setting, uiLanguage, store, profileVersion, loadText, signal }: BatchPlanInput): Promise<BatchPlan> {
  const pairs: BatchPair[] = [];
  const stored: StoredPair[] = [];
  const failures: BatchFailure[] = [];
  const plans: BulkOperationPlan[] = [];
  const first = variants[0];
  // A planning error that does not depend on a posting (an invalid UI language) shows before the first text is loaded.
  if (first) planExplanation(setting, { variant: first, master, posting: { title: "", company: "", text: "" }, uiLanguage });
  for (const posting of postings) {
    if (signal?.aborted) break;
    let text: string;
    try {
      text = await loadText(posting.id);
    } catch (error) {
      failures.push({ postingId: posting.id, title: posting.title, reason: messageOf(error) });
      continue;
    }
    if (signal?.aborted) break;
    if (text.trim() === "") {
      failures.push({ postingId: posting.id, title: posting.title, reason: "The posting has no text to explain" });
      continue;
    }
    for (const variant of variants) {
      const sent = { title: posting.title, company: posting.company, text };
      const found = store ? await storedExplanation({ store, postingId: posting.id, profileVersion }, { model: setting.model, variant, posting: sent }) : undefined;
      if (found) {
        stored.push({ postingId: posting.id, variantId: variant.id, score: found.score });
        continue;
      }
      plans.push(planExplanation(setting, { variant, master, posting: sent, uiLanguage }));
      pairs.push({ posting, variant, text });
    }
  }
  return { pairs, stored, failures, cost: plans.length === 0 ? undefined : combinedPlan(setting, plans) };
}

export interface BatchProgress {
  done: number;
  total: number;
}

/** What one explained pair reports: its score, and whether it could not be stored. */
export interface PairResult {
  score: number;
  cacheFailed?: true;
}

export interface ExplainedPair {
  postingId: string;
  variantId: string;
  score: number;
  cacheFailed: boolean;
}

export interface BatchOutcome {
  explained: ExplainedPair[];
  failed: BatchFailure[];
  /** True when the batch was stopped before every pair was tried. */
  stopped: boolean;
  /** Pairs not tried because the batch was stopped. */
  remaining: number;
}

export interface RunBatchInput {
  pairs: readonly BatchPair[];
  /** Explains one pair and stores the result (`explainFitCached`); a rejection fails this pair only. */
  explain: (pair: BatchPair) => Promise<PairResult>;
  /** Stops before the next pair when aborted; the pair in flight finishes. */
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: BatchProgress) => void) | undefined;
  /** Called as each pair finishes, so that its score can be shown at once. */
  onExplained?: ((pair: ExplainedPair) => void) | undefined;
}

/** Runs the pairs one after another. A failed pair is listed with its reason and does not stop the others; stopping keeps what was done. */
export async function runExplanationBatch({ pairs, explain, signal, onProgress, onExplained }: RunBatchInput): Promise<BatchOutcome> {
  const explained: ExplainedPair[] = [];
  const failed: BatchFailure[] = [];
  let tried = 0;
  onProgress?.({ done: 0, total: pairs.length });
  for (const pair of pairs) {
    if (signal?.aborted) break;
    try {
      const result = await explain(pair);
      const done: ExplainedPair = { postingId: pair.posting.id, variantId: pair.variant.id, score: result.score, cacheFailed: result.cacheFailed === true };
      explained.push(done);
      onExplained?.(done);
    } catch (error) {
      failed.push({ postingId: pair.posting.id, variantId: pair.variant.id, title: pair.posting.title, reason: messageOf(error) });
    }
    tried += 1;
    onProgress?.({ done: tried, total: pairs.length });
  }
  return { explained, failed, stopped: tried < pairs.length, remaining: pairs.length - tried };
}
