// @vitest-environment happy-dom
import { render } from "preact";
import { defaultAiTaskSettings, planReranking, type ProfileVariant } from "@job-radar/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RerankCostConfirmation } from "../src/components/RerankCostConfirmation.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";

const variant: ProfileVariant = { id: "v", label: "V", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] };

let container: HTMLElement | undefined;

function show(setting: ReturnType<typeof defaultAiTaskSettings>["reranking"], postings: number, cached: number, messages: Messages = en) {
  const plan = planReranking(setting, postings, variant);
  if (plan.status !== "needs-confirmation") throw new Error("the test needs a plan that asks");
  const onConfirm = vi.fn();
  const onDecline = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  render(<RerankCostConfirmation messages={messages} plan={plan} uncached={postings} cached={cached} onConfirm={onConfirm} onDecline={onDecline} />, container);
  return { plan, container, onConfirm, onDecline };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

describe("RerankCostConfirmation", () => {
  const priced = { ...defaultAiTaskSettings().reranking, costLimitUsd: 0.0001 };

  it("shows the estimate, the limit and the two choices", () => {
    const { plan, container: root } = show(priced, 40, 0);
    if (plan.estimate.costUsd === undefined) throw new Error("the model needs a price");
    expect(root.querySelector("h3")?.textContent).toBe("Rerank with the AI model?");
    expect(root.querySelector('[data-part="estimate"]')?.textContent).toBe(`Estimated cost: up to ${en.usd(plan.estimate.costUsd)}`);
    expect(root.querySelector('[data-part="limit"]')?.textContent).toBe("Limit of this task: $0.0001");
    expect(root.querySelector('[data-part="scope"]')?.textContent).toBe("40 postings to rerank in 4 requests");
    expect(root.querySelector('[data-part="cached"]')).toBeNull();
    expect([...root.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Rerank anyway", "Use the fused ranking"]);
  });

  it("says how many postings the cache already covers", () => {
    const { container: root } = show(priced, 10, 25);
    expect(root.querySelector('[data-part="cached"]')?.textContent).toContain("25 postings are not part of the estimate");
  });

  it("calls the matching handler for each choice", () => {
    const { container: root, onConfirm, onDecline } = show(priced, 10, 0);
    (root.querySelector('[data-choice="decline"]') as HTMLButtonElement).click();
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    (root.querySelector('[data-choice="confirm"]') as HTMLButtonElement).click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("says that the cost is unknown for a model without a price", () => {
    const { container: root } = show({ ...priced, model: "unpriced-model-1" }, 10, 0);
    expect(root.querySelector('[data-part="estimate"]')?.textContent).toBe("Estimated cost: unknown");
    expect(root.textContent).toContain("The price of this model is not known");
  });

  it("is shown in German too", () => {
    const { container: root } = show(priced, 10, 0, de);
    expect([...root.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Trotzdem bewerten", "Fusionierte Rangfolge nutzen"]);
  });
});
