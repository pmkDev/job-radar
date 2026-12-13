import { type AiCallContext, AI_PROVIDER_IDS, type AiProvider, type AiTaskSetting, type JudgeCalibration } from "@job-radar/core";
import type { AiKeyProvider } from "./ai-keys.js";
import { AI_CALLS } from "./ai-calls.js";

/**
 * The calibration state of the judge in the app. The judge counts only once it is calibrated against the user's
 * labels; no calibration record exists yet (the judge calibration ticket delivers it), so this is always "not-calibrated"
 * and no judge call is made, whatever the judge task's setting says.
 */
export function judgeCalibration(): JudgeCalibration {
  return "not-calibrated";
}

/** The judge stage for the explanation: the provider of the judge task in this visit and its setting. Undefined when the task is off or its provider has no key here. */
export function judgeStage(setting: AiTaskSetting, providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined): { provider: AiProvider; setting: AiTaskSetting; calibration: JudgeCalibration } | undefined {
  if (!setting.enabled || setting.provider === "browser" || !AI_PROVIDER_IDS.includes(setting.provider)) return undefined;
  const provider = providerFor(setting.provider, AI_CALLS.judge);
  return provider ? { provider, setting, calibration: judgeCalibration() } : undefined;
}
