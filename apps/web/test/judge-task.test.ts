import { describe, expect, it } from "vitest";
import { fakeAiProvider, JUDGE_PROMPT_VERSION, type AiTaskSetting, type JudgeCalibrationRecord } from "@job-radar/core";
import { judgeCalibration, judgeStage } from "../src/judge-task.js";

const setting: AiTaskSetting = { provider: "ollama", model: "judge-model:1b", enabled: true, costLimitUsd: 0.5 };
const record = (changes: Partial<JudgeCalibrationRecord> = {}): JudgeCalibrationRecord => ({ model: "judge-model:1b", promptVersion: JUDGE_PROMPT_VERSION, kappa: 0.7, labels: 30, date: "2026-12-14", ...changes });
const providerFor = () => fakeAiProvider().provider;

describe("the calibration of the judge in the app", () => {
  it("counts the judge's verdicts only for a model whose committed record reaches the threshold", () => {
    expect(judgeStage(setting, providerFor, [record()])?.calibration).toBe("calibrated");
    expect(judgeCalibration("judge-model:1b", [record({ kappa: 0.5 })])).toBe("not-calibrated");
    expect(judgeStage(setting, providerFor, [record({ kappa: 0.5 })])?.calibration).toBe("not-calibrated");
    expect(judgeStage(setting, providerFor, [record({ model: "another-model:1b" })])?.calibration).toBe("not-calibrated");
    expect(judgeStage(setting, providerFor, [])?.calibration).toBe("not-calibrated");
  });

  it("is not calibrated with the records the repository ships, which are none yet", () => {
    expect(judgeStage(setting, providerFor)?.calibration).toBe("not-calibrated");
  });

  it("has no stage when the judge task is off or has no provider", () => {
    expect(judgeStage({ ...setting, enabled: false }, providerFor, [record()])).toBeUndefined();
    expect(judgeStage(setting, () => undefined, [record()])).toBeUndefined();
  });
});
