import { OUTCOME_CLASSES, type OutcomeClass } from "@job-radar/core";
import { FAKE_EMBEDDING_MODEL } from "./fake-embedder.js";
import { MIN_OUTCOME_SAMPLE, type ClassPlace, type OutcomeReport } from "./outcomes.js";
import { pad } from "./report.js";

const STAGE_LABELS = { bm25: "BM25", dense: "dense", fused: "fused" } as const;

const CLASS_LABELS: Record<OutcomeClass, string> = { offer: "offer", invited: "invited", rejected: "rejected", "no-answer": "no answer" };

const place = ({ meanPlace }: ClassPlace): string => (meanPlace === undefined ? "n/a" : meanPlace.toFixed(2));

/**
 * The report of the outcome check: the sample size, the size of each outcome class, the mean place of its postings in
 * the ranking of each stage, and how often a posting of a positive outcome was placed above a negative one.
 */
export function formatOutcomeReport(report: OutcomeReport): string {
  const { stages } = report;
  const sizes = Object.fromEntries(OUTCOME_CLASSES.map((outcome) => [outcome, stages[0]?.classes[outcome].n ?? 0])) as Record<OutcomeClass, number>;
  const lines = [
    `Outcomes: ${report.sample} applications with an outcome (${OUTCOME_CLASSES.map((outcome) => `${sizes[outcome]} ${CLASS_LABELS[outcome]}`).join(", ")}). Pending applications are not part of the data.`,
    `Variants: ${report.variants.length === 0 ? "none" : report.variants.map((variant) => `${variant.variantId} ${variant.n}${variant.scored ? "" : " (not scored: a single application has no ranking to compare)"}`).join(", ")}`,
  ];
  if (report.withoutText > 0) lines.push(`${report.withoutText} scored ${report.withoutText === 1 ? "application has" : "applications have"} no posting text; ${report.withoutText === 1 ? "its" : "their"} place says nothing about the posting.`);
  lines.push(
    "",
    "Mean place of the postings of each outcome in the ranking of their variant's postings (1.00 = the top of the ranking, 0.00 = the bottom, 0.50 = no information):",
    pad([
      ["class", "n", ...stages.map(({ stage }) => STAGE_LABELS[stage])],
      ...OUTCOME_CLASSES.map((outcome) => [CLASS_LABELS[outcome], String(sizes[outcome]), ...stages.map((stage) => place(stage.classes[outcome]))]),
    ]),
    "",
    "Offer or invitation placed above rejection or no answer, in the same variant (0.50 = as often as not, 1.00 = always):",
    pad([
      ["stage", "pairs", "won", "share"],
      ...stages.map(({ stage, separation }) => [STAGE_LABELS[stage], String(separation.pairs), String(separation.wins), separation.share === undefined ? "n/a" : separation.share.toFixed(2)]),
    ]),
    "",
    `The dense stage embeds with the fake hashing model (${FAKE_EMBEDDING_MODEL}), so its numbers say nothing about a real embedding model. The reranked stage is not measured: its fake reranker reads ratings, which applications do not have.`,
  );
  if (report.sample < MIN_OUTCOME_SAMPLE) {
    lines.push(`The sample of ${report.sample} is below ${MIN_OUTCOME_SAMPLE} applications: read these numbers as anecdotes, not as a measurement. Outcomes also depend on much that a posting text does not show.`);
  }
  return `${lines.join("\n")}\n`;
}
