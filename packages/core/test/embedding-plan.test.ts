import { describe, expect, it } from "vitest";
import { defaultAiTaskSettings, planEmbedding, type AiTaskSetting } from "@job-radar/core";

const gemini: AiTaskSetting = { provider: "gemini", model: "gemini-embedding-2", enabled: true, costLimitUsd: 0.25 };
const texts = (count: number, chars: number): string[] => Array.from({ length: count }, () => "x".repeat(chars));

describe("planEmbedding", () => {
  it("is within the limit for a few texts on Gemini and counts one call per batch of 64", () => {
    const plan = planEmbedding(gemini, texts(130, 400));
    expect(plan.status).toBe("within-limit");
    if (plan.status === "disabled") return;
    expect(plan.estimate.calls).toBe(3);
    expect(plan.estimate.costUsd).toBeGreaterThan(0);
  });

  it("needs confirmation when the estimate is above the limit", () => {
    const plan = planEmbedding({ ...gemini, costLimitUsd: 0.000001 }, texts(500, 4_000));
    expect(plan).toMatchObject({ status: "needs-confirmation", reason: "The estimated cost is above the limit of this task" });
  });

  it("needs confirmation for a model without a known price", () => {
    const plan = planEmbedding({ ...gemini, model: "invented-embedding-model" }, texts(10, 400));
    expect(plan).toMatchObject({ status: "needs-confirmation", reason: 'The price of "invented-embedding-model" is unknown' });
  });

  it("costs nothing on the browser model and on Ollama", () => {
    const defaults = defaultAiTaskSettings().embedding;
    expect(planEmbedding(defaults, texts(1_000, 4_000)).status).toBe("within-limit");
    expect(planEmbedding({ ...defaults, provider: "ollama", model: "invented-local-model" }, texts(1_000, 4_000)).status).toBe("within-limit");
  });

  it("does not run for a task that is switched off", () => {
    expect(planEmbedding({ ...gemini, enabled: false }, texts(1, 10)).status).toBe("disabled");
  });
});
