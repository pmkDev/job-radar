import type { BulkOperationPlan } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";

interface EmbeddingCostConfirmationProps {
  messages: Messages;
  /** The plan of the embedding calls; only a plan that needs confirmation asks. */
  plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }>;
  /** How many texts (the query and the posting chunks without a stored vector) the estimate covers. */
  texts: number;
  onConfirm: () => void;
  onDecline: () => void;
}

/**
 * Asks before the embedding step of a shortlist run when its estimate is above the embedding task's limit (or cannot be
 * priced): shows the estimate and the limit and offers two choices, to embed anyway or to rank without embeddings. The
 * caller answers the dense stage's approval with the choice.
 */
export function EmbeddingCostConfirmation({ messages, plan, texts, onConfirm, onDecline }: EmbeddingCostConfirmationProps) {
  const text = messages.embeddingConfirmation;
  const { estimate } = plan;
  return (
    <section class="notice rerank-confirmation embedding-confirmation" role="alertdialog" aria-labelledby="embedding-confirmation-title">
      <h3 id="embedding-confirmation-title">{text.title}</h3>
      <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>
      <ul>
        <li data-part="estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="limit">{text.limit(messages.usd(plan.limitUsd))}</li>
        <li data-part="scope">{text.scope(texts, estimate.calls)}</li>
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
