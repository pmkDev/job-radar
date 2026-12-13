import { costOfTokens, estimateAiCost, JobRadarError, type AiProvider, type AiUsage, type EmbeddingRequest, type StructuredRequest } from "@job-radar/core";
import { measuredCostOf } from "./claude-code-provider.js";

/** The USD per million tokens of a model, or undefined when it has none; the price table of the core by default, a scripted one in tests. */
export type PriceOf = (model: string, tokens: AiUsage) => number | undefined;

/** Characters one answer is expected to take at most, for the estimate before a request: ten postings of about fifty characters, with room for thinking. */
export const ESTIMATED_ANSWER_CHARS = 4000;

export interface CostCeilingOptions {
  /** The most the run may cost, in USD. */
  limitUsd: number;
  /** The price of a call; the core's price table by default. */
  priceOf?: PriceOf;
}

/**
 * The hard cost ceiling of one run, shared by every model of it. Before each request the guard adds the estimate of
 * that request to what the run has cost so far (the tokens the providers reported) and refuses the request when the sum
 * would pass the limit, so a run stops before it is exceeded, not after. A model without a price cannot be bounded and
 * is refused too, unless it runs locally. An answer that carries the cost its tool measured (Claude Code's `total_cost_usd`)
 * is counted at that cost instead of the price table; the estimate before the request is checked all the same.
 */
export interface CostCeiling {
  readonly limitUsd: number;
  /** What the run has cost so far, in USD (the measured cost where the answer carries one, else reported tokens at the price table, else the estimate). */
  readonly spentUsd: number;
  /** True once a request was refused. */
  readonly exceeded: boolean;
  /** Throws `COST_LIMIT_EXCEEDED` when a request was refused: the stages swallow a failed request, so the run checks this between its steps. */
  assertWithin(): void;
  /** Wraps a provider so that its requests count against the ceiling. `local` models cost nothing. */
  guard(provider: AiProvider, options?: { local?: boolean }): AiProvider;
}

const usd = (value: number): string => `${value.toFixed(4)} USD`;

export function costCeiling({ limitUsd, priceOf = costOfTokens }: CostCeilingOptions): CostCeiling {
  if (!Number.isFinite(limitUsd) || limitUsd < 0) throw new JobRadarError("INVALID_OPTION", `The cost ceiling must be a number of 0 or more, not ${limitUsd}`);
  let spentUsd = 0;
  let exceeded = false;
  let reason: string | undefined;

  const refuse = (message: string): never => {
    exceeded = true;
    reason ??= message;
    throw new JobRadarError("COST_LIMIT_EXCEEDED", message);
  };

  /** The most the request may cost: priced from its text, so a price table without the model refuses it. */
  function estimateOf(model: string, inputChars: number, outputChars: number, local: boolean): number {
    if (local) return 0;
    const tokens = estimateAiCost({ model, inputChars, outputChars }).tokens;
    const price = priceOf(model, tokens);
    if (price === undefined) return refuse(`The price of "${model}" is unknown, so the cost of the run cannot be bounded by the ceiling of ${usd(limitUsd)}`);
    return price;
  }

  function admit(estimate: number): void {
    if (exceeded) refuse(reason ?? "The cost ceiling was reached");
    if (spentUsd + estimate > limitUsd) refuse(`The next request is estimated at ${usd(estimate)} and the run has cost ${usd(spentUsd)}, which would pass the ceiling of ${usd(limitUsd)}`);
  }

  return {
    limitUsd,
    get spentUsd() {
      return spentUsd;
    },
    get exceeded() {
      return exceeded;
    },
    assertWithin() {
      if (exceeded) throw new JobRadarError("COST_LIMIT_EXCEEDED", `${reason ?? "The cost ceiling was reached"}; the run was stopped at ${usd(spentUsd)} before it passed the ceiling, and its numbers are not reported`);
    },
    guard(provider, { local = false } = {}) {
      const guarded: AiProvider = { id: provider.id, capabilities: provider.capabilities };
      const { generateStructured, embed } = provider;
      if (generateStructured) {
        guarded.generateStructured = async (request: StructuredRequest) => {
          const inputChars = request.prompt.length + (request.cachePrefix?.length ?? 0) + JSON.stringify(request.schema).length;
          const estimate = estimateOf(request.model, inputChars, ESTIMATED_ANSWER_CHARS, local);
          admit(estimate);
          const answer = await generateStructured.call(provider, request);
          spentUsd += local ? 0 : (measuredCostOf(answer) ?? (answer.usage === undefined ? undefined : priceOf(request.model, answer.usage)) ?? estimate);
          return answer;
        };
      }
      if (embed) {
        guarded.embed = async (request: EmbeddingRequest) => {
          const estimate = estimateOf(request.model, request.texts.reduce((sum, text) => sum + text.length, 0), 0, local);
          admit(estimate);
          const result = await embed.call(provider, request);
          spentUsd += local ? 0 : (result.usage === undefined ? undefined : priceOf(request.model, result.usage)) ?? estimate;
          return result;
        };
      }
      return guarded;
    },
  };
}
