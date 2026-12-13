import { CLAUDE_CODE_CAVEAT } from "./eval-provider.js";
import type { ExplanationEvalResult } from "./explanation-eval.js";
import type { KappaResult } from "@job-radar/core";
import type { RankAgreement } from "./explanation-metrics.js";

const share = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

function agreementText(agreement: RankAgreement): string {
  switch (agreement.kind) {
    case "value":
      return `${agreement.coefficient.toFixed(3)} (${agreement.labels} labels)`;
    case "too-few-labels":
      return `too few labels (${agreement.labels} of at least ${agreement.needed} needed)`;
    case "no-variation":
      return `not defined (${agreement.labels} labels, but all ratings or all scores are equal)`;
  }
}

function kappaText(kappa: KappaResult): string {
  if (kappa.kind === "value") return `Cohen's kappa ${kappa.kappa.toFixed(3)} over ${kappa.labels} labelled statements (observed agreement ${kappa.observedAgreement.toFixed(3)})`;
  return kappa.reason === "no-labels" ? "Cohen's kappa is not defined (no labelled statements)" : `Cohen's kappa is not defined (${kappa.labels} labelled statements, but the judge and the labels each give every statement the same label)`;
}

/** The judge's lines: its kappa and whether its verdicts count, or that the judge is off. */
function judgeLines({ judge, embeddingAgreement }: ExplanationEvalResult): string[] {
  const lines: string[] = [];
  if (judge.state === "off") lines.push(`Judge: off (${judge.reason}); no judge verdict is counted, and no metric above depends on one.`);
  else {
    const { calibration } = judge;
    lines.push(`Judge calibration (model ${calibration.model}${judge.transport === undefined || judge.transport === "fake" ? "" : `, transport ${judge.transport}`}, prompt ${calibration.promptVersion}): ${kappaText(calibration.kappa)}, threshold ${calibration.threshold}`);
    const { bothSupported, judgeOnly, labelOnly, bothUnsupported } = calibration.confusion;
    lines.push(`  verdicts against labels: ${bothSupported} both supported, ${bothUnsupported} both unsupported, ${judgeOnly} supported only by the judge, ${labelOnly} supported only by the label`);
    lines.push(calibration.counted ? "  Judge verdicts: counted (the kappa reaches the threshold)." : "  Judge verdicts: NOT counted (the kappa is below the threshold or not defined); no metric above depends on a judge verdict, and a borderline statement stays similar, not fully checked.");
  }
  if (embeddingAgreement !== undefined) {
    const { model, decided, agreeing, borderline, rate } = embeddingAgreement;
    lines.push(`Embedding stage against the labels (model ${model}): ${share(rate)} (${agreeing} of ${decided} decided statements agree; ${borderline} borderline, left to the judge)`);
  }
  return lines;
}

/** The report of an explanation run as text: the metrics, the judge's kappa and whether its verdicts count, with the prompt, the model and the schema version they were measured with. */
export function formatExplanationReport(result: ExplanationEvalResult, thresholdProblems?: readonly string[]): string {
  const { schemaValidity, statements, scoreSpread, ratingAgreement } = result;
  const lines = [
    `task: explanation (${result.fake ? "fake" : "real"} provider ${result.providerId}, model ${result.model}, prompt ${result.promptVersion}, answer schema version ${result.answerSchemaVersion})`,
    `transport: ${result.transport}`,
    `${result.postings} postings, each explained ${result.runsPerPosting} times: ${result.requests} requests`,
    "",
    `Schema validity: ${share(schemaValidity.rate)} (${schemaValidity.valid} valid, ${schemaValidity.repaired} repaired, ${schemaValidity.failed} failed of ${result.requests} requests; only a first answer that follows the schema counts as valid)`,
    `Unsupported statements: ${share(statements.unsupportedRate)} (${statements.unsupported} of ${statements.total}; ${statements.supported} supported, ${statements.similar} similar, ${statements.unchecked} unchecked; the target is 0)`,
    scoreSpread === undefined
      ? "Score spread over the runs of a posting: n/a"
      : `Score spread over the ${result.runsPerPosting} runs of a posting (highest minus lowest, 0 to 100): mean ${scoreSpread.mean.toFixed(1)}, max ${scoreSpread.max} over ${scoreSpread.postings} postings`,
    `Agreement with the user's ratings (Spearman rank correlation of score and 0-to-3 rating, from -1 to 1): ${agreementText(ratingAgreement.overall)}`,
    ...ratingAgreement.variants.map(({ variantId, agreement }) => `  variant ${variantId}: ${agreementText(agreement)}`),
    ...judgeLines(result),
    result.fake
      ? "The answers are scripted and the model is fake: the numbers guard the schema check, the evidence check and the metrics, not the quality of a real model."
      : "A real model answered. The invented postings are few, so the numbers are a rough guide, not a benchmark; they hold for this model, this prompt version and this dataset only.",
    ...(result.transport === "claude-code" || (result.judge.state === "measured" && result.judge.transport === "claude-code") ? [CLAUDE_CODE_CAVEAT] : []),
  ];
  if (thresholdProblems !== undefined) lines.push(thresholdProblems.length === 0 ? "Thresholds: all met." : `Thresholds: NOT met\n${thresholdProblems.map((problem) => `  ${problem}`).join("\n")}`);
  return `${lines.join("\n")}\n`;
}
