import { AI_PRICE_TABLE_VERSION, DEFAULT_SEARCHES_PER_CALL, estimateAiCost, WEB_SEARCH_USD_PER_SEARCH, type TokenEstimate } from "./ai-prices.js";
import { AI_PROVIDERS, AI_TASKS, type AiTaskId, type AiTaskSetting } from "./ai-tasks.js";

/** Slack for float rounding: an estimate equal to the limit up to rounding is within it. */
const COST_EPSILON_USD = 1e-9;

/**
 * The cost guard: before a bulk operation, estimate what it costs and decide whether the user must confirm.
 * It decides; the caller asks the user and runs the calls.
 */

export interface BulkOperation {
  task: AiTaskId;
  /** Number of model calls the operation makes. */
  calls: number;
  /** Characters one call sends (prompt, schema, text) and expects back. */
  inputCharsPerCall: number;
  outputCharsPerCall: number;
  /** Searches one call may run at most, for tasks that use web search. Defaults to the adapter's limit of 5. */
  searchesPerCall?: number;
}

interface PlanBase {
  task: AiTaskId;
  limitUsd: number;
}

export type BulkOperationPlan =
  /** The task is switched off: the operation must not run, and nothing is estimated. */
  | (PlanBase & { status: "disabled"; reason: string })
  /** The estimate is within the task's limit, or the model runs locally. Run without asking. */
  | (PlanBase & { status: "within-limit"; estimate: BulkCostEstimate })
  /** The estimate is above the limit, or the model has no known price: ask before running. */
  | (PlanBase & { status: "needs-confirmation"; estimate: BulkCostEstimate; reason: string });

export interface BulkCostEstimate {
  model: string;
  calls: number;
  /** An upper bound: for tasks with structured output it includes one repair retry per call. */
  tokens: TokenEstimate;
  /** Upper bound of web searches, which are charged per search on top of the tokens; 0 for tasks without web search. */
  searches: number;
  /** Undefined when the model has no price in the table: unknown, not free. 0 for a local model. */
  costUsd?: number;
  priceTableVersion: string;
}

/**
 * An upper bound, not a forecast. A structured answer that fails validation is asked for once more, so each call
 * of a structured-output task counts twice; a web search call counts the most searches it may run, each charged
 * on top of the tokens.
 */
function estimateBulk(setting: AiTaskSetting, operation: BulkOperation): BulkCostEstimate {
  const calls = Math.max(0, Math.floor(operation.calls));
  const definition = AI_TASKS[operation.task];
  const attempts = definition.requires.includes("structuredOutput") ? 2 : 1;
  const searchesPerCall = definition.requires.includes("webSearch") ? Math.max(0, Math.floor(operation.searchesPerCall ?? DEFAULT_SEARCHES_PER_CALL)) : 0;
  const searches = searchesPerCall * calls;
  const one = estimateAiCost({ model: setting.model, inputChars: operation.inputCharsPerCall, outputChars: operation.outputCharsPerCall });
  const tokens = { inputTokens: one.tokens.inputTokens * calls * attempts, outputTokens: one.tokens.outputTokens * calls * attempts };
  const base = { model: setting.model, calls, tokens, searches, priceTableVersion: AI_PRICE_TABLE_VERSION };
  if (AI_PROVIDERS[setting.provider].local) return { ...base, searches: 0, costUsd: 0 };
  return one.status === "priced" ? { ...base, costUsd: one.costUsd * calls * attempts + searches * WEB_SEARCH_USD_PER_SEARCH } : base;
}

/**
 * Plans a bulk operation of one task. A task switched off cannot run. Otherwise the cost is estimated from the
 * price table; an estimate above the task's limit, or a cost that cannot be priced, needs confirmation.
 * An estimate equal to the limit, up to a tiny epsilon for float rounding, does not.
 */
export function planBulkOperation(setting: AiTaskSetting, operation: BulkOperation): BulkOperationPlan {
  const base = { task: operation.task, limitUsd: setting.costLimitUsd };
  if (!setting.enabled) {
    return { ...base, status: "disabled", reason: `${AI_TASKS[operation.task].label} is switched off` };
  }
  if (!Number.isFinite(operation.calls)) {
    return { ...base, status: "needs-confirmation", estimate: { ...estimateBulk(setting, { ...operation, calls: 0 }) }, reason: "The number of calls is not a finite number" };
  }
  const estimate = estimateBulk(setting, operation);
  if (estimate.costUsd === undefined) {
    return { ...base, status: "needs-confirmation", estimate, reason: `The price of "${setting.model}" is unknown` };
  }
  if (estimate.costUsd > setting.costLimitUsd + COST_EPSILON_USD) {
    return { ...base, status: "needs-confirmation", estimate, reason: "The estimated cost is above the limit of this task" };
  }
  return { ...base, status: "within-limit", estimate };
}
