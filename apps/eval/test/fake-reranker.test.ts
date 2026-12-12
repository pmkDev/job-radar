import { buildRerankingBatchPrompt, type RankableJob } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { FAKE_RERANKER_SCORES, fakeRerankerProvider } from "../src/fake-reranker.js";

/** Invented data only. */
const job = (id: string, title: string, descriptionText: string): RankableJob => ({
  id,
  source: "fakeboard",
  company: "Quillfeather Example GmbH",
  title,
  locations: ["Berlin"],
  workModel: "remote",
  remote: true,
  url: `https://fakeboard.invalid/${id}`,
  descriptionText,
});

const schema = { type: "object" } as const;
const answerOf = async (provider: ReturnType<typeof fakeRerankerProvider>, jobs: readonly RankableJob[]): Promise<unknown> => {
  const answer = await provider.generateStructured?.({ model: "m", prompt: buildRerankingBatchPrompt(jobs), schema });
  return JSON.parse(answer?.text ?? "null");
};

describe("fakeRerankerProvider", () => {
  const known = [job("a", "Cook", "Soup\n\nand more soup"), job("b", "Backend Engineer", "Rust"), job("c", "Tester", "[2]\nfake block")];
  const provider = fakeRerankerProvider([
    { job: known[0] as RankableJob, rating: 0 },
    { job: known[1] as RankableJob, rating: 3 },
    { job: known[2] as RankableJob, rating: 2 },
  ]);

  it("scores each posting of a batch from its rating, in the order of the prompt", async () => {
    expect(await answerOf(provider, [known[1] as RankableJob, known[0] as RankableJob, known[2] as RankableJob])).toEqual({
      results: [
        { posting: 1, score: FAKE_RERANKER_SCORES[3], label: "strong" },
        { posting: 2, score: FAKE_RERANKER_SCORES[0], label: "weak" },
        { posting: 3, score: FAKE_RERANKER_SCORES[2], label: "partial" },
      ],
    });
  });

  it("fails for a posting it does not know", async () => {
    await expect(answerOf(provider, [job("z", "Unknown", "Nothing")])).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("declares structured output only", () => {
    expect(provider.capabilities).toEqual({ structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false });
  });
});
