import { describe, expect, it } from "vitest";
import type { AiProvider, EmbeddingRequest, StructuredRequest } from "@job-radar/core";
import { costCeiling, type PriceOf } from "../src/cost-ceiling.js";

/** A scripted price table: 1 USD per million input tokens and 2 per million output tokens for "scripted-model", nothing for any other. */
const priceOf: PriceOf = (model, tokens) => (model === "scripted-model" ? (tokens.inputTokens * 1 + tokens.outputTokens * 2) / 1_000_000 : undefined);

function fakeProvider(usage: { inputTokens: number; outputTokens: number } | undefined): { provider: AiProvider; sent: StructuredRequest[]; embedded: EmbeddingRequest[] } {
  const sent: StructuredRequest[] = [];
  const embedded: EmbeddingRequest[] = [];
  const provider: AiProvider = {
    id: "fake-provider",
    capabilities: { structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false },
    async generateStructured(request) {
      sent.push(request);
      return { text: "{}", ...(usage === undefined ? {} : { usage }) };
    },
    async embed(request) {
      embedded.push(request);
      return { vectors: request.texts.map(() => [1, 0]) };
    },
  };
  return { provider, sent, embedded };
}

/** 3,500 characters are 1,000 tokens at the estimate's 3.5 characters per token. */
const request = (model = "scripted-model"): StructuredRequest => ({ model, prompt: "x".repeat(3500 - 2), schema: {} });

describe("the cost ceiling", () => {
  it("lets requests through while the estimate stays within the limit and counts the reported tokens", async () => {
    const { provider, sent } = fakeProvider({ inputTokens: 1000, outputTokens: 0 });
    const ceiling = costCeiling({ limitUsd: 1, priceOf });
    const guarded = ceiling.guard(provider);
    await guarded.generateStructured?.(request());
    await guarded.generateStructured?.(request());
    expect(sent).toHaveLength(2);
    expect(ceiling.spentUsd).toBeCloseTo(0.002, 9);
    expect(ceiling.exceeded).toBe(false);
    expect(() => ceiling.assertWithin()).not.toThrow();
  });

  it("refuses the request whose estimate would pass the limit, before it is sent, and keeps refusing", async () => {
    // One request is estimated at 1,000 input tokens and 4,000 characters (1,143 tokens) of answer: 0.00329 USD.
    const { provider, sent } = fakeProvider({ inputTokens: 1000, outputTokens: 1 });
    const ceiling = costCeiling({ limitUsd: 0.0045, priceOf });
    const guarded = ceiling.guard(provider);
    await guarded.generateStructured?.(request());
    const spent = ceiling.spentUsd;
    expect(spent).toBeCloseTo(0.001002, 9);
    // 0.001002 spent plus 0.00329 estimated is 0.0043: within. The second request goes; the third would pass the limit.
    await guarded.generateStructured?.(request());
    await expect(guarded.generateStructured?.(request())).rejects.toMatchObject({ code: "COST_LIMIT_EXCEEDED" });
    await expect(guarded.generateStructured?.(request())).rejects.toMatchObject({ code: "COST_LIMIT_EXCEEDED" });
    expect(sent).toHaveLength(2);
    expect(ceiling.spentUsd).toBeLessThanOrEqual(0.0045);
    expect(ceiling.exceeded).toBe(true);
    expect(() => ceiling.assertWithin()).toThrowError(expect.objectContaining({ code: "COST_LIMIT_EXCEEDED" }));
  });

  it("counts the estimate for a provider that reports no tokens, so that it cannot run past the limit unseen", async () => {
    const { provider, sent } = fakeProvider(undefined);
    const ceiling = costCeiling({ limitUsd: 0.01, priceOf });
    const guarded = ceiling.guard(provider);
    for (let index = 0; index < 10; index++) await guarded.generateStructured?.(request()).catch(() => undefined);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThan(10);
    expect(ceiling.spentUsd).toBeLessThanOrEqual(0.01);
  });

  it("refuses a model without a price, which cannot be bounded, unless it runs locally", async () => {
    const { provider, sent } = fakeProvider({ inputTokens: 1, outputTokens: 1 });
    const ceiling = costCeiling({ limitUsd: 100, priceOf });
    await expect(ceiling.guard(provider).generateStructured?.(request("unpriced-model"))).rejects.toThrow(/price of "unpriced-model" is unknown/);
    expect(sent).toHaveLength(0);
    const local = costCeiling({ limitUsd: 0, priceOf });
    await local.guard(provider, { local: true }).generateStructured?.(request("unpriced-model"));
    expect(sent).toHaveLength(1);
    expect(local.spentUsd).toBe(0);
  });

  it("counts embeddings against the same ceiling", async () => {
    const { provider, embedded } = fakeProvider(undefined);
    const ceiling = costCeiling({ limitUsd: 0.0015, priceOf });
    const guarded = ceiling.guard(provider);
    // 3,500 characters are 1,000 tokens: 0.001 USD.
    await guarded.embed?.({ model: "scripted-model", texts: ["y".repeat(3500)] });
    await expect(guarded.embed?.({ model: "scripted-model", texts: ["y".repeat(3500)] })).rejects.toMatchObject({ code: "COST_LIMIT_EXCEEDED" });
    expect(embedded).toHaveLength(1);
  });

  it("refuses a limit that is not a number of 0 or more", () => {
    for (const limitUsd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => costCeiling({ limitUsd })).toThrowError(expect.objectContaining({ code: "INVALID_OPTION" }));
  });
});
