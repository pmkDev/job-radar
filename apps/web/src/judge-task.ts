import { type AiCallContext, AI_PROVIDER_IDS, type AiProvider, type AiTaskSetting, type JudgeCalibration, type JudgeCalibrationRecord, judgeCalibrationFor } from "@job-radar/core";
import type { AiKeyProvider } from "./ai-keys.js";
import { AI_CALLS } from "./ai-calls.js";

/**
 * The calibration state of the judge model in the app, from the calibration records committed in the repository: the
 * judge counts only for a model whose record (for the current judge prompt) reaches the kappa threshold. With a record
 * below the threshold, a record for another model or no record, it is "not-calibrated" and no judge call is made,
 * whatever the judge task's setting says.
 */
export function judgeCalibration(model: string, records?: readonly JudgeCalibrationRecord[]): JudgeCalibration {
  return judgeCalibrationFor(model, records);
}

/** The judge stage for the explanation: the provider of the judge task in this visit and its setting. Undefined when the task is off or its provider has no key here. */
export function judgeStage(setting: AiTaskSetting, providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined, records?: readonly JudgeCalibrationRecord[]): { provider: AiProvider; setting: AiTaskSetting; calibration: JudgeCalibration } | undefined {
  if (!setting.enabled || setting.provider === "browser" || !AI_PROVIDER_IDS.includes(setting.provider)) return undefined;
  const provider = providerFor(setting.provider, AI_CALLS.judge);
  return provider ? { provider, setting, calibration: judgeCalibration(setting.model, records) } : undefined;
}
