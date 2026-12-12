import type { BulkOperationPlan } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";

interface RerankCostConfirmationProps {
  messages: Messages;
  /** The plan of the run; only a plan that needs confirmation asks. */
  plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }>;
  /** How many postings the estimate covers (`RerankRunPlan.uncached`) and how many the rerank cache already holds (`RerankRunPlan.cached`). */
  uncached: number;
  cached: number;
  onConfirm: () => void;
  onDecline: () => void;
}

/**
 * Asks before the reranking step when its estimate is above the task's limit (or cannot be priced): shows the estimate
 * and the limit and offers two choices, to rerank anyway or to use the fused ranking. The caller runs the step on
 * `onConfirm` and passes `declined: true` to the reranking stage on `onDecline`.
 */
export function RerankCostConfirmation({ messages, plan, uncached, cached, onConfirm, onDecline }: RerankCostConfirmationProps) {
  const text = messages.rerankConfirmation;
  const { estimate } = plan;
  return (
    <section class="notice rerank-confirmation" role="alertdialog" aria-labelledby="rerank-confirmation-title">
      <h3 id="rerank-confirmation-title">{text.title}</h3>
      <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>
      <ul>
        <li data-part="estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="limit">{text.limit(messages.usd(plan.limitUsd))}</li>
        <li data-part="scope">{text.scope(uncached, estimate.calls)}</li>
        {cached > 0 && <li data-part="cached">{text.cached(cached)}</li>}
      </ul>
      <p class="setting-hint">{text.declineHint}</p>
      <div class="rerank-confirmation-actions">
        <button type="button" data-choice="confirm" onClick={onConfirm}>
          {text.confirm}
        </button>
        <button type="button" data-choice="decline" onClick={onDecline}>
          {text.decline}
        </button>
      </div>
    </section>
  );
}
