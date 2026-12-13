import type { Embedder, JudgeStage, SimilarityStage } from "@job-radar/core";

/**
 * The embedding and judge stages of the evidence check, asked at the moment a check runs, as "Explain fit" asks them.
 * The embedder is the embedding task's model when that task is on and its model is ready, otherwise undefined; the judge
 * is the judge task's provider, setting and calibration state, or undefined when the task is off or its provider is not
 * set up. A check without them is the weaker one: a term outside the skill and synonym list stays `unchecked`.
 */
export interface EvidenceStages {
  embedder?: (() => Embedder | undefined) | undefined;
  judge?: (() => JudgeStage | undefined) | undefined;
}

/** The options of `checkCvEvidence`, `answerApplicationQuestion` and `checkClaimSupport` for the stages that can run now. */
export function stageOptions(stages: EvidenceStages | undefined): { similarity?: SimilarityStage; judge?: JudgeStage } {
  const embedder = stages?.embedder?.();
  const judge = stages?.judge?.();
  return { ...(embedder ? { similarity: { embedder } } : {}), ...(judge ? { judge } : {}) };
}

/**
 * What the stages that can run now are, as a string that changes exactly when the stages do: for the dependencies of an
 * effect that checks again then (the model of the page becoming ready, a task switched on), and not on every render.
 */
export function stageKey(stages: EvidenceStages | undefined): string {
  const { similarity, judge } = stageOptions(stages);
  return `${similarity?.embedder.model ?? "-"}|${judge ? `${judge.setting.provider}/${judge.setting.model}/${judge.calibration}` : "-"}`;
}
