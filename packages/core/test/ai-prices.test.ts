import { describe, expect, it } from "vitest";
import { AI_PRICE_TABLE_VERSION, AI_PRICES, estimateAiCost, OPENAI_PINNED_MODEL } from "@job-radar/core";

describe("estimateAiCost", () => {
  it("estimates tokens from text lengths and prices them from the table", () => {
    const estimate = estimateAiCost({ model: "claude-sonnet-5-5", inputChars: 35_000, outputChars: 7_000 });
    expect(estimate).toEqual({
      status: "priced",
      model: "claude-sonnet-5-5",
      tokens: { inputTokens: 10_000, outputTokens: 2_000 },
      costUsd: (10_000 * 2 + 2_000 * 10) / 1_000_000,
      priceTableVersion: AI_PRICE_TABLE_VERSION,
    });
  });

  it("is deterministic for the same inputs", () => {
    const request = { model: "gemini-3.5-flash", inputChars: 12_345, outputChars: 678 };
    expect(estimateAiCost(request)).toEqual(estimateAiCost(request));
  });

  it("reports a model without a price as unknown, with tokens and the table version, never as zero", () => {
    const estimate = estimateAiCost({ model: "unlisted-model:1b", inputChars: 350, outputChars: 35 });
    expect(estimate).toEqual({
      status: "unknown-model",
      model: "unlisted-model:1b",
      tokens: { inputTokens: 100, outputTokens: 10 },
      priceTableVersion: AI_PRICE_TABLE_VERSION,
    });
    expect(estimate).not.toHaveProperty("costUsd");
  });

  it("lists local Ollama models with price 0, as priced and not unknown", () => {
    expect(estimateAiCost({ model: "qwen3:14b", inputChars: 3_500, outputChars: 350 })).toMatchObject({ status: "priced", costUsd: 0 });
  });

  it("prices the pinned OpenAI model", () => {
    expect(OPENAI_PINNED_MODEL).toBe("gpt-6-luna");
    expect(AI_PRICES[OPENAI_PINNED_MODEL]).toEqual({ inputPerMillion: 0.1, outputPerMillion: 0.5 });
    expect(estimateAiCost({ model: OPENAI_PINNED_MODEL, inputChars: 3_500, outputChars: 350 }).status).toBe("priced");
  });

  it("does not mistake inherited object keys for models", () => {
    expect(estimateAiCost({ model: "constructor", inputChars: 1, outputChars: 1 }).status).toBe("unknown-model");
  });

  it("uses the long-prompt prices above the threshold", () => {
    const price = AI_PRICES["claude-haiku-5-5"];
    if (!price?.longPrompt) throw new Error("Expected a long-prompt price");
    const long = estimateAiCost({ model: "claude-haiku-5-5", inputChars: 350_007, outputChars: 0 });
    expect(long.status === "priced" && long.costUsd).toBeCloseTo((100_002 * price.longPrompt.inputPerMillion) / 1_000_000, 10);
    const atThreshold = estimateAiCost({ model: "claude-haiku-5-5", inputChars: 350_000, outputChars: 0 });
    expect(atThreshold.status === "priced" && atThreshold.costUsd).toBeCloseTo((100_000 * price.inputPerMillion) / 1_000_000, 10);
    const short = estimateAiCost({ model: "claude-haiku-5-5", inputChars: 3_500, outputChars: 0 });
    expect(short.status === "priced" && short.costUsd).toBeCloseTo((1_000 * price.inputPerMillion) / 1_000_000, 10);
  });

  it("never returns a non-finite cost for NaN or infinite lengths", () => {
    const estimate = estimateAiCost({ model: "claude-haiku-5-5", inputChars: Number.NaN, outputChars: Number.POSITIVE_INFINITY });
    expect(estimate).toMatchObject({ status: "priced", tokens: { inputTokens: 0, outputTokens: 0 }, costUsd: 0 });
  });

  it("treats empty or negative lengths as zero tokens", () => {
    const estimate = estimateAiCost({ model: "claude-haiku-5-5", inputChars: 0, outputChars: -5 });
    expect(estimate).toMatchObject({ status: "priced", tokens: { inputTokens: 0, outputTokens: 0 }, costUsd: 0 });
  });
});
