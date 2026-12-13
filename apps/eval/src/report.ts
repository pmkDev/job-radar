import { RATING_MAPPING } from "./metrics.js";
import { SUCCESS_TARGET, type EvalResult, type Metrics, type RankingMetrics } from "./evaluate.js";
import type { SearchRun } from "./search.js";

const number = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

/** Rows of cells as a table with aligned columns: the first column left, the others right. */
export function pad(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? "").length)));
  return rows.map((row) => row.map((cell, column) => (column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0))).join("  ").trimEnd()).join("\n");
}

function metricsTable(result: EvalResult): string {
  const { ks } = result;
  const metricCells = (metrics: Metrics): string[] => [number(metrics.recall), number(metrics.precision), number(metrics.ndcg), number(metrics.mrr)];
  return pad([
    ["variant", "postings", `Recall@${ks.recall}`, `Precision@${ks.precision}`, `nDCG@${ks.ndcg}`, "MRR"],
    ...result.variants.map((variant) => [variant.variantId, String(variant.postings), ...metricCells(variant.metrics)]),
    ["mean", "", ...metricCells(result.mean)],
  ]);
}

const RANKING_LABELS = { bm25: "BM25", dense: "dense", fused: "fused", reranked: "reranked" } as const;

/** The metrics of BM25, dense and fused side by side: one row per variant and ranking, then the mean of each ranking. */
function rankingsTable(rankings: readonly RankingMetrics[], result: EvalResult): string {
  const { ks } = result;
  const metricCells = (metrics: Metrics): string[] => [number(metrics.recall), number(metrics.precision), number(metrics.ndcg), number(metrics.mrr)];
  const variantIds = rankings[0]?.variants.map((variant) => variant.variantId) ?? [];
  const rows: string[][] = [["variant", "ranking", `Recall@${ks.recall}`, `Precision@${ks.precision}`, `nDCG@${ks.ndcg}`, "MRR"]];
  for (const variantId of variantIds) {
    for (const { ranking, variants } of rankings) {
      const found = variants.find((variant) => variant.variantId === variantId);
      if (found !== undefined) rows.push([variantId, RANKING_LABELS[ranking], ...metricCells(found.metrics)]);
    }
  }
  for (const { ranking, mean } of rankings) rows.push(["mean", RANKING_LABELS[ranking], ...metricCells(mean)]);
  return pad(rows);
}

/** The metrics table of a run: BM25, dense and fused side by side for a fused stage, the one ranking's table otherwise. */
const resultTable = (result: EvalResult): string => (result.rankings === undefined ? metricsTable(result) : rankingsTable(result.rankings, result));

const targetLines = (result: EvalResult): string[] =>
  result.variants.map(
    (variant) =>
      `  ${variant.variantId}: ${variant.target.met ? "met" : "not met"} (${Math.round(variant.target.interestingShare * SUCCESS_TARGET.topK)} of the top ${SUCCESS_TARGET.topK} interesting, ${variant.target.clearlyFittingMissing} clearly fitting missing from the top ${SUCCESS_TARGET.clearlyFittingWithin})`,
  );

/** How much of the top of each ranking the ratings cover: the trust level of the numbers above. */
const coverageLines = (result: EvalResult): string[] =>
  result.variants.length === 0
    ? []
    : [
        "Coverage per variant: how many of the top 20 places hold a rated posting. Only rated postings are ranked, so a variant with fewer than 20 rated postings cannot reach 20 of 20, and its numbers describe a smaller pool than the postings you see in the app.",
        ...result.variants.map((variant) => `  ${variant.variantId}: ${variant.coverage.rated} of ${variant.coverage.of} rated`),
      ];

const ratingScaleLine = `Rating scale 0 to 3: a rating of ${RATING_MAPPING.interesting} or ${RATING_MAPPING.clearlyFitting} is "interesting" and counts as a hit in Recall, Precision and MRR; only a rating of ${RATING_MAPPING.clearlyFitting} is "clearly fitting". nDCG uses the rating itself as the gain.`;
const successTargetLine = `Success target per variant: at least half of the top ${SUCCESS_TARGET.topK} rated interesting, and no clearly fitting posting missing from the top ${SUCCESS_TARGET.clearlyFittingWithin}.`;

/** The settings of the stage that ranked, as a phrase. */
function settingsOf(result: EvalResult): string {
  const { dense, fusion, reranking } = result;
  if (reranking !== undefined && fusion !== undefined && dense !== undefined) {
    return `query builder ${result.queryBuilder}, BM25 k1 ${result.bm25.k1}, b ${result.bm25.b}, embedding model ${dense.embeddingModel}, chunks of ${dense.chunkSize} words overlapping by ${dense.chunkOverlap}, best ${dense.bestChunks} chunks, Reciprocal Rank Fusion constant ${fusion.constant}, ${result.models.some((entry) => entry.stage === "reranking" && entry.kind === "real") ? "reranker" : "fake reranker"} ${reranking.model} with prompt ${reranking.promptVersion} (${reranking.sent} postings in ${reranking.batches} requests, ${reranking.failedBatches} failed, ${reranking.repairedBatches} repaired)`;
  }
  if (fusion !== undefined && dense !== undefined) {
    return `query builder ${result.queryBuilder}, BM25 k1 ${result.bm25.k1}, b ${result.bm25.b}, embedding model ${dense.embeddingModel}, chunks of ${dense.chunkSize} words overlapping by ${dense.chunkOverlap}, best ${dense.bestChunks} chunks, Reciprocal Rank Fusion constant ${fusion.constant}`;
  }
  if (dense === undefined) return `query builder ${result.queryBuilder}, BM25 k1 ${result.bm25.k1}, b ${result.bm25.b}`;
  return `query builder ${result.queryBuilder}, embedding model ${dense.embeddingModel}, chunks of ${dense.chunkSize} words overlapping by ${dense.chunkOverlap}, best ${dense.bestChunks} chunks`;
}

/** Which stages ran a real model and which the fake one, so that a reader never takes fake numbers for a model's. */
function modelLines(result: EvalResult, notes: readonly string[]): string[] {
  if (result.models.length === 0) return [];
  const lines = result.models.map((entry) => `${entry.stage === "dense" ? "embeddings" : "reranking"}: ${entry.kind === "real" ? `REAL model ${entry.model} (${entry.provider}${entry.transport === "claude-code" ? " through Claude Code" : ""})` : `fake model ${entry.model}`}`);
  const fake = result.models.some((entry) => entry.kind === "fake");
  const real = result.models.some((entry) => entry.kind === "real");
  return [
    ...lines.map((line) => `  ${line}`),
    ...notes.map((note) => `  ${note}`),
    ...(fake && !real ? ["  Only fake models ran: the numbers guard the stages and say nothing about a real model."] : []),
    ...(fake && real ? ["  A stage ran a fake model: its numbers say nothing about a real model."] : []),
  ];
}

/** The report of a run as text: the metrics per variant, the mapping of the rating scale and the success target. */
export function formatReport(result: EvalResult, thresholdProblems?: readonly string[] | "not applicable", modelNotes: readonly string[] = []): string {
  const lines = [
    `stage: ${result.stage} (${settingsOf(result)})`,
    ...modelLines(result, modelNotes),
    "",
    resultTable(result),
    "",
    ...(result.rankings === undefined
      ? []
      : [
          result.reranking === undefined
            ? "The fused ranking is the stage's result; BM25 and dense are measured on the same postings and ranks, so the table shows what fusion adds."
            : `The reranked ranking is the stage's result; BM25, dense and fused are measured on the same postings and ranks, so the table shows what reranking adds. ${result.models.some((entry) => entry.stage === "reranking" && entry.kind === "real") ? "The reranker is a real model, so the reranked numbers measure it on this dataset." : "The fake reranker scores every posting from its rating, so the reranked numbers guard the stage, not the quality of a real model."}`,
          "",
        ]),
    ratingScaleLine,
    successTargetLine,
    ...targetLines(result),
    ...coverageLines(result),
  ];
  if (result.unratedVariants.length > 0) lines.push(`Variants without ratings, not measured: ${result.unratedVariants.join(", ")}`);
  if (thresholdProblems === "not applicable") lines.push("Thresholds: not checked (they are for another stage or other K).");
  else if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}

/**
 * The report of a parameter search: the split rule, the chosen parameters, and the training and the test metrics
 * as two separate tables. Only the test table says how well the chosen parameters work on unseen ratings.
 */
export function formatSearchReport(run: SearchRun): string {
  const { rule, chosen, test, train } = run;
  const share = Math.round(rule.testShare * 100);
  const lines = [
    `stage: ${test.stage}, parameter search`,
    "",
    `Split (${rule.name}, always the same for the same dataset): stratified by ${rule.strata}, ${share}% test. ${rule.description}`,
    `Training set: ${run.trainLabels} labels. Test set: ${run.testLabels} labels.`,
    "",
    `Search: ${run.candidates} candidates (${run.dimensions.map((dimension) => `${dimension.name}: ${dimension.values.join(", ")}`).join("; ")}), picked by the ${run.objective}@${train.ks.ndcg} over the variants, measured on the training set only.`,
    `Chosen parameters: ${Object.entries(chosen).map(([name, value]) => `${name} ${value}`).join(", ")}`,
    "",
    "Training metrics (the set the parameters were picked on, so they are optimistic):",
    resultTable(train),
    "",
    "Test metrics (labels the search never read):",
    resultTable(test),
    "",
    ratingScaleLine,
    successTargetLine,
    ...targetLines(test),
    ...coverageLines(test),
  ];
  const unrated = test.unratedVariants;
  if (unrated.length > 0) lines.push(`Variants without ratings in the test set, not measured: ${unrated.join(", ")}`);
  return `${lines.join("\n")}\n`;
}
