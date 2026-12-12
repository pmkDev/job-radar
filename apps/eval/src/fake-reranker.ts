import { buildRerankingBatchPrompt, JobRadarError, labelOfScore, type AiProvider, type Rating, type RankableJob, type StructuredRequest } from "@job-radar/core";

/** The name of the fake reranker's model; a change of its scoring changes the name, so that records of different scorings are not compared. */
export const FAKE_RERANKER_MODEL = "fake-reranker-v1";

/** The score the fake reranker gives each rating: inside the band of the label (strong 70 and above, partial 40 to 69, weak below 40). */
export const FAKE_RERANKER_SCORES: Readonly<Record<Rating, number>> = { 0: 10, 1: 35, 2: 65, 3: 90 };

const OPEN = "<postings>\n";
const CLOSE = "\n</postings>";

/** The postings of a batch prompt as the prompt shows them, without their number, in order. */
function blocksOf(prompt: string): string[] {
  const start = prompt.indexOf(OPEN);
  const end = prompt.lastIndexOf(CLOSE);
  if (start < 0 || end < start) return [];
  return prompt
    .slice(start + OPEN.length, end)
    .split(/\n(?=\[\d+\]\n)/)
    .map((block) => block.replace(/^\[\d+\]\n/, ""));
}

/**
 * A fake reranking model for the runner, with no network and no cost: it answers every posting with the score of the
 * rating the dataset gives it, so the reranked ranking is what a perfect reranker would make of the fused top. It
 * recognises a posting by the text the prompt shows for it (the core's own prompt builder renders the key). The numbers
 * guard the stage (batching, prompt, validation, ordering), not what a real model would find. A posting it does not
 * know fails the request with `UNEXPECTED_RESPONSE`.
 */
export function fakeRerankerProvider(rated: readonly { job: RankableJob; rating: Rating }[]): AiProvider {
  const ratings = new Map<string, Rating>();
  for (const { job, rating } of rated) {
    const [block] = blocksOf(buildRerankingBatchPrompt([job]));
    if (block !== undefined && !ratings.has(block)) ratings.set(block, rating);
  }
  return {
    id: "fake-reranker",
    capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false },
    async generateStructured(request: StructuredRequest) {
      const results = blocksOf(request.prompt).map((block, index) => {
        const rating = ratings.get(block);
        if (rating === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "The fake reranker was asked about a posting that the dataset does not rate");
        const score = FAKE_RERANKER_SCORES[rating];
        return { posting: index + 1, score, label: labelOfScore(score) };
      });
      const text = JSON.stringify({ results });
      // A deterministic stand-in for the token counts of a real model (about four characters per token), so that the eval telemetry has tokens to add up.
      return { text, usage: { inputTokens: Math.ceil(request.prompt.length / 4), outputTokens: Math.ceil(text.length / 4) } };
    },
  };
}
