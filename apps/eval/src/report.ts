import { RATING_MAPPING } from "./metrics.js";
import { SUCCESS_TARGET, type EvalResult, type Metrics } from "./evaluate.js";

const number = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

function pad(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? "").length)));
  return rows.map((row) => row.map((cell, column) => (column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0))).join("  ").trimEnd()).join("\n");
}

/** The report of a run as text: the metrics per variant, the mapping of the rating scale and the success target. */
export function formatReport(result: EvalResult, thresholdProblems?: readonly string[] | "not applicable"): string {
  const { ks } = result;
  const metricCells = (metrics: Metrics): string[] => [number(metrics.recall), number(metrics.precision), number(metrics.ndcg), number(metrics.mrr)];
  const table = pad([
    ["variant", "postings", `Recall@${ks.recall}`, `Precision@${ks.precision}`, `nDCG@${ks.ndcg}`, "MRR"],
    ...result.variants.map((variant) => [variant.variantId, String(variant.postings), ...metricCells(variant.metrics)]),
    ["mean", "", ...metricCells(result.mean)],
  ]);
  const target = result.variants.map(
    (variant) =>
      `  ${variant.variantId}: ${variant.target.met ? "met" : "not met"} (${Math.round(variant.target.interestingShare * SUCCESS_TARGET.topK)} of the top ${SUCCESS_TARGET.topK} interesting, ${variant.target.clearlyFittingMissing} clearly fitting missing from the top ${SUCCESS_TARGET.clearlyFittingWithin})`,
  );
  const lines = [
    `stage: ${result.stage} (query builder ${result.queryBuilder}, BM25 k1 ${result.bm25.k1}, b ${result.bm25.b})`,
    "",
    table,
    "",
    `Rating scale 0 to 3: a rating of ${RATING_MAPPING.interesting} or ${RATING_MAPPING.clearlyFitting} is "interesting" and counts as a hit in Recall, Precision and MRR; only a rating of ${RATING_MAPPING.clearlyFitting} is "clearly fitting". nDCG uses the rating itself as the gain.`,
    `Success target per variant: at least half of the top ${SUCCESS_TARGET.topK} rated interesting, and no clearly fitting posting missing from the top ${SUCCESS_TARGET.clearlyFittingWithin}.`,
    ...target,
  ];
  if (result.unratedVariants.length > 0) lines.push(`Variants without ratings, not measured: ${result.unratedVariants.join(", ")}`);
  if (thresholdProblems === "not applicable") lines.push("Thresholds: not checked (they are for another stage or other K).");
  else if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}
