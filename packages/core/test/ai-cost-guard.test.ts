import { describe, expect, it } from "vitest";
import { AI_PRICE_TABLE_VERSION, defaultAiTaskSettings, planBulkOperation, WEB_SEARCH_USD_PER_SEARCH, type AiTaskSetting } from "@job-radar/core";

const settings = defaultAiTaskSettings();
// 100 reranking calls of 35,000 input and 3,500 output chars: 10,000 and 1,000 tokens each on Haiku.
// Reranking has structured output, so the estimate counts a repair retry per call: twice the tokens.
const rerank = { task: "reranking", inputCharsPerCall: 35_000, outputCharsPerCall: 3_500 } as const;
const perCall = (2 * (10_000 * 0.1 + 1_000 * 0.5)) / 1_000_000;

describe("planBulkOperation", () => {
  it("estimates the whole batch from the per-call estimate", () => {
    const plan = planBulkOperation({ ...settings.reranking, costLimitUsd: 10 }, { ...rerank, calls: 100 });
    expect(plan.status).toBe("within-limit");
    if (plan.status === "disabled") return;
    expect(plan.estimate).toMatchObject({ model: "claude-haiku-5-5", calls: 100, tokens: { inputTokens: 2_000_000, outputTokens: 200_000 }, searches: 0, priceTableVersion: AI_PRICE_TABLE_VERSION });
    expect(plan.estimate.costUsd).toBeCloseTo(perCall * 100, 10);
  });

  it("counts web searches as an upper bound on top of the tokens, and no repair retry for them", () => {
    const research = { task: "research", calls: 10, inputCharsPerCall: 3_500, outputCharsPerCall: 3_500 } as const;
    const plan = planBulkOperation({ ...settings.research, costLimitUsd: 10 }, research);
    if (plan.status === "disabled") throw new Error("research is on by default");
    // Sonnet: 1,000 tokens in and out per call, 5 searches per call by default.
    expect(plan.estimate).toMatchObject({ searches: 50, tokens: { inputTokens: 10_000, outputTokens: 10_000 } });
    expect(plan.estimate.costUsd).toBeCloseTo((10_000 * 2 + 10_000 * 10) / 1_000_000 + 50 * WEB_SEARCH_USD_PER_SEARCH, 10);
    const fewer = planBulkOperation({ ...settings.research, costLimitUsd: 10 }, { ...research, searchesPerCall: 2 });
    if (fewer.status !== "disabled") expect(fewer.estimate.searches).toBe(20);
  });

  it("asks for confirmation when the searches alone exceed the limit", () => {
    const plan = planBulkOperation({ ...settings.research, costLimitUsd: 0.4 }, { task: "research", calls: 10, inputCharsPerCall: 35, outputCharsPerCall: 35 });
    expect(plan.status).toBe("needs-confirmation");
  });

  it("requires confirmation for a batch over the limit and not under it", () => {
    const limit = { ...settings.reranking, costLimitUsd: perCall * 100 * 1.01 };
    expect(planBulkOperation(limit, { ...rerank, calls: 100 }).status).toBe("within-limit");
    const over = planBulkOperation(limit, { ...rerank, calls: 102 });
    expect(over.status).toBe("needs-confirmation");
    if (over.status === "needs-confirmation") expect(over.reason).toContain("above the limit");
  });

  it("does not require confirmation at exactly the limit", () => {
    const exact: AiTaskSetting = { ...settings.reranking, costLimitUsd: perCall };
    expect(planBulkOperation(exact, { ...rerank, calls: 1 }).status).toBe("within-limit");
  });

  it("does not run a task that is switched off", () => {
    const plan = planBulkOperation({ ...settings.judge, enabled: false }, { task: "judge", calls: 1, inputCharsPerCall: 10, outputCharsPerCall: 10 });
    expect(plan).toMatchObject({ status: "disabled", task: "judge", reason: "Judge is switched off" });
    expect(plan).not.toHaveProperty("estimate");
  });

  it("treats a local model as free", () => {
    const local: AiTaskSetting = { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 0.01 };
    const plan = planBulkOperation(local, { ...rerank, calls: 10_000 });
    expect(plan.status).toBe("within-limit");
    if (plan.status !== "disabled") expect(plan.estimate.costUsd).toBe(0);
  });

  it("tolerates float rounding at the limit", () => {
    const rounded: AiTaskSetting = { ...settings.reranking, costLimitUsd: perCall - 1e-12 };
    expect(planBulkOperation(rounded, { ...rerank, calls: 1 }).status).toBe("within-limit");
    const clearlyOver: AiTaskSetting = { ...settings.reranking, costLimitUsd: perCall - 1e-6 };
    expect(planBulkOperation(clearlyOver, { ...rerank, calls: 1 }).status).toBe("needs-confirmation");
  });

  it("asks for confirmation when a remote model has no price, instead of assuming it is free", () => {
    const unknown: AiTaskSetting = { provider: "anthropic", model: "claude-unlisted-1", enabled: true, costLimitUsd: 100 };
    const plan = planBulkOperation(unknown, { ...rerank, calls: 1 });
    expect(plan.status).toBe("needs-confirmation");
    if (plan.status === "needs-confirmation") {
      expect(plan.reason).toContain("unknown");
      expect(plan.estimate).not.toHaveProperty("costUsd");
    }
  });

  it("estimates zero calls as free", () => {
    const plan = planBulkOperation(settings.reranking, { ...rerank, calls: 0 });
    expect(plan).toMatchObject({ status: "within-limit", estimate: { costUsd: 0 } });
  });
});

describe("planBulkOperation with an invalid number of calls", () => {
  it("asks for confirmation instead of passing a NaN estimate", () => {
    const plan = planBulkOperation(settings.reranking, { task: "reranking", calls: Number.NaN, inputCharsPerCall: 100, outputCharsPerCall: 10 });
    expect(plan.status).toBe("needs-confirmation");
  });
});
