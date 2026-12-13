import { describe, expect, it } from "vitest";
import { cohensKappa, JUDGE_CALIBRATIONS, JUDGE_KAPPA_THRESHOLD, JUDGE_PROMPT_VERSION, judgeCalibrationFor, judgeVerdictsCounted, parseJudgeCalibrationRecords, type JudgeCalibrationRecord } from "../src/index.js";

const repeat = (value: boolean, count: number): boolean[] => new Array<boolean>(count).fill(value);

describe("Cohen's kappa", () => {
  it("is 1 for perfect agreement", () => {
    expect(cohensKappa([true, true, false, false], [true, true, false, false])).toEqual({ kind: "value", labels: 4, kappa: 1, observedAgreement: 1 });
  });

  it("is 0 for chance-level agreement: half the items agree and each rater says yes half the time", () => {
    // Observed 2/4, expected 0.5 * 0.5 + 0.5 * 0.5 = 0.5, so (0.5 - 0.5) / 0.5.
    expect(cohensKappa([true, true, false, false], [true, false, true, false])).toMatchObject({ kind: "value", kappa: 0, observedAgreement: 0.5 });
  });

  it("is -1 when the raters always disagree", () => {
    expect(cohensKappa([true, false], [false, true])).toMatchObject({ kind: "value", kappa: -1, observedAgreement: 0 });
  });

  it("matches the textbook example: 20 yes-yes, 5 yes-no, 10 no-yes, 15 no-no", () => {
    // Observed 35/50 = 0.7; the first rater says yes 25 times, the second 30 times: expected 0.5 * 0.6 + 0.5 * 0.4 = 0.5; kappa (0.7 - 0.5) / 0.5 = 0.4.
    const first = [...repeat(true, 20), ...repeat(true, 5), ...repeat(false, 10), ...repeat(false, 15)];
    const second = [...repeat(true, 20), ...repeat(false, 5), ...repeat(true, 10), ...repeat(false, 15)];
    const result = cohensKappa(first, second);
    expect(result.kind === "value" ? result.kappa : undefined).toBeCloseTo(0.4, 10);
    expect(result).toMatchObject({ labels: 50, observedAgreement: 0.7 });
  });

  it("has no value when both raters give every item the same label", () => {
    expect(cohensKappa(repeat(true, 5), repeat(true, 5))).toEqual({ kind: "undefined", labels: 5, reason: "no-variation" });
    expect(cohensKappa(repeat(false, 3), repeat(false, 3))).toEqual({ kind: "undefined", labels: 3, reason: "no-variation" });
  });

  it("is 0, not undefined, when only one rater always says the same", () => {
    expect(cohensKappa(repeat(true, 4), [true, true, false, false])).toMatchObject({ kind: "value", kappa: 0 });
  });

  it("has no value without items, and refuses lists of different lengths", () => {
    expect(cohensKappa([], [])).toEqual({ kind: "undefined", labels: 0, reason: "no-labels" });
    expect(() => cohensKappa([true], [true, false])).toThrowError(expect.objectContaining({ code: "INVALID_OPTION" }));
  });
});

describe("whether the judge's verdicts count", () => {
  it("counts them from the threshold up, and never for an undefined kappa", () => {
    const at = (kappa: number) => ({ kind: "value" as const, labels: 10, kappa, observedAgreement: 0.9 });
    expect(judgeVerdictsCounted(at(JUDGE_KAPPA_THRESHOLD))).toBe(true);
    expect(judgeVerdictsCounted(at(JUDGE_KAPPA_THRESHOLD - 0.01))).toBe(false);
    expect(judgeVerdictsCounted({ kind: "undefined", labels: 4, reason: "no-variation" })).toBe(false);
  });
});

describe("the calibration record of a judge model", () => {
  const record = (changes: Partial<JudgeCalibrationRecord> = {}): JudgeCalibrationRecord => ({ model: "judge-model-a", promptVersion: JUDGE_PROMPT_VERSION, kappa: 0.7, labels: 40, date: "2026-12-14", ...changes });

  it("calibrates a model whose record reaches the threshold for the current prompt", () => {
    expect(judgeCalibrationFor("judge-model-a", [record()])).toBe("calibrated");
    expect(judgeCalibrationFor("judge-model-a", [record({ kappa: JUDGE_KAPPA_THRESHOLD })])).toBe("calibrated");
  });

  it("does not calibrate with a record below the threshold, for another model or prompt version, or with none", () => {
    expect(judgeCalibrationFor("judge-model-a", [record({ kappa: 0.59 })])).toBe("not-calibrated");
    expect(judgeCalibrationFor("judge-model-b", [record()])).toBe("not-calibrated");
    expect(judgeCalibrationFor("judge-model-a", [record({ promptVersion: "judge@0" })])).toBe("not-calibrated");
    expect(judgeCalibrationFor("judge-model-a", [])).toBe("not-calibrated");
  });

  it("ships no record yet, so no model is calibrated", () => {
    expect(JUDGE_CALIBRATIONS).toEqual([]);
    expect(judgeCalibrationFor("judge-model-a")).toBe("not-calibrated");
  });

  it("validates records from untrusted data", () => {
    expect(parseJudgeCalibrationRecords([record()])).toEqual([record()]);
    const bad = (value: unknown) => expect(() => parseJudgeCalibrationRecords(value)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
    bad({});
    bad([record({ kappa: 1.5 })]);
    bad([record({ labels: 0 })]);
    bad([record({ date: "14.12.2026" })]);
    bad([record({ model: " " })]);
    bad([record(), record()]);
    bad([{ ...record(), note: "x" }]);
  });
});
