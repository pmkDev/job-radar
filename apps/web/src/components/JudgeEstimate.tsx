import type { BulkOperationPlan } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";

/** The `cost` texts of a view that shows the judge stage's estimate. */
type JudgeText = Pick<Messages["tailorCv"]["cost"], "judgeWithin" | "judgeAbove" | "judgeUnknown">;

/**
 * The estimate of the judge stage's one call for borderline lines, shown with the estimate of the generation. The judge
 * never asks the user: a call above its own limit, or one that cannot be priced, is skipped and the lines stay "not fully checked".
 */
export function JudgeEstimate({ plan, text, messages }: { plan: BulkOperationPlan; text: JudgeText; messages: Messages }) {
  if (plan.status === "disabled") return null;
  const { estimate } = plan;
  const sentence =
    estimate.costUsd === undefined ? text.judgeUnknown(estimate.model) : plan.status === "needs-confirmation" ? text.judgeAbove(estimate.model, messages.usd(estimate.costUsd), messages.usd(plan.limitUsd)) : text.judgeWithin(estimate.model, messages.usd(estimate.costUsd), messages.usd(plan.limitUsd));
  return (
    <p class="detail-note explanation-estimate" data-part="judge-estimate" data-status={plan.status}>
      {sentence}
    </p>
  );
}
