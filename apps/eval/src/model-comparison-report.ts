import { RATING_MAPPING } from "./metrics.js";
import { pad } from "./report.js";
import type { Metrics } from "./evaluate.js";
import type { ModelComparison } from "./model-comparison.js";

const number = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));
const metricCells = (metrics: Metrics): string[] => [number(metrics.recall), number(metrics.precision), number(metrics.ndcg), number(metrics.mrr)];

/** The line that says what to change to make another model the default, where the one-line constant lives. */
export const CHANGE_DEFAULT_HINT =
  'To change the default: set BROWSER_EMBEDDING_MODEL_ID in packages/core/src/browser-model.ts to the model id and run "npm run pin:browser-model" (it writes the commit and the file hashes); the app, the settings and this command then read the new model.';

/** The eval runs the models on the Node backend; the app runs them with the WebAssembly runtime in the page. */
export const BACKEND_NOTE =
  "Backend: the eval runs the models on onnxruntime-node (quantised q8, as the app); the app runs them on onnxruntime-web (WebAssembly). The weights are the same, the numerics can differ slightly, so the numbers say something about the app, not everything.";

/**
 * The comparison as text: the models side by side (model, commit, date, mean metrics of the test part), then the metrics
 * per variant, the parameters each model's search chose, and which model the measurement favours.
 */
export function formatComparisonReport(comparison: ModelComparison, date: Date, options: { fakeModels?: boolean } = {}): string {
  const fake = options.fakeModels === true;
  const { ks, candidates } = comparison;
  const day = date.toISOString().slice(0, 10);
  const first = candidates[0]?.run;
  const metricHeads = [`Recall@${ks.recall}`, `Precision@${ks.precision}`, `nDCG@${ks.ndcg}`, "MRR"];
  const sideBySide = pad([
    ["model", "revision", "date", ...metricHeads],
    ...candidates.map(({ id, revision, run }) => [id, revision.slice(0, 12), day, ...metricCells(run.test.mean)]),
  ]);
  const variantIds = first?.test.variants.map((variant) => variant.variantId) ?? [];
  const perVariant = pad([
    ["variant", "model", ...metricHeads],
    ...variantIds.flatMap((variantId) =>
      candidates.flatMap(({ id, run }) => {
        const found = run.test.variants.find((variant) => variant.variantId === variantId);
        return found === undefined ? [] : [[variantId, id, ...metricCells(found.metrics)]];
      }),
    ),
  ]);
  const lines = [
    `Embedding model comparison on ${day}: stage ${comparison.stage}, the models run one after the other on the same dataset and the same split.`,
    first === undefined ? "" : `Split (${first.rule.name}): ${first.trainLabels} training labels, ${first.testLabels} test labels. Each model's parameters (${first.dimensions.map((dimension) => dimension.name).join(", ")}) are searched on the training labels only; the metrics below are the test labels' mean over the variants.`,
    "",
    sideBySide,
    "",
    "Per variant (test labels):",
    perVariant,
    "",
    ...candidates.map(({ id, run }) => `Chosen parameters for ${id}: ${Object.entries(run.chosen).map(([name, value]) => `${name} ${value}`).join(", ")}`),
    "",
    `Rating scale 0 to 3: a rating of ${RATING_MAPPING.interesting} or ${RATING_MAPPING.clearlyFitting} is "interesting" and counts as a hit; only a rating of ${RATING_MAPPING.clearlyFitting} is "clearly fitting".`,
    fake ? "Result: not a measurement. Fake models stand in for the candidates, so no model is better or worse and the default is not questioned." : decisionLine(comparison),
    BACKEND_NOTE,
    "A small dataset decides little: the difference may be noise. Run it on your own dataset (--local <name>) before changing the default.",
  ];
  if (comparison.changesDefault && !fake) lines.push(CHANGE_DEFAULT_HINT);
  return `${lines.join("\n")}\n`;
}

function decisionLine({ better, basis, defaultId, candidates }: ModelComparison): string {
  if (basis === "tie") return `Result: no difference on the test labels; the default ${defaultId} stays.`;
  const mean = (id: string): Metrics | undefined => candidates.find((candidate) => candidate.id === id)?.run.test.mean;
  const best = mean(better);
  const other = candidates.find((candidate) => candidate.id !== better);
  const against = other === undefined ? undefined : other.run.test.mean;
  const margin = basis === "mean nDCG on the test set" ? `nDCG ${number(best?.ndcg)} against ${number(against?.ndcg)}` : `MRR ${number(best?.mrr)} against ${number(against?.mrr)}`;
  return better === defaultId ? `Result: ${better} is better (${margin}, by ${basis}) and is the default already.` : `Result: ${better} is better (${margin}, by ${basis}) than the default ${defaultId}.`;
}
