import { describe, expect, it } from "vitest";
import { checkPinChange, currentPins } from "../scripts/pin-guard.js";

const base = { reranking: "model-a-1", embedding: "model-e-1" };

describe("pin guard", () => {
  it("passes when no pin changed", () => {
    const result = checkPinChange({ basePins: base, headPins: { ...base }, changedPaths: ["README.md"], description: "" });
    expect(result.passed).toBe(true);
  });

  it("passes a pin change with the baseline changed", () => {
    const result = checkPinChange({
      basePins: base,
      headPins: { ...base, reranking: "model-a-2" },
      changedPaths: ["packages/core/src/ai-tasks.ts", "apps/eval/baselines/bm25-golden.json"],
      description: "",
    });
    expect(result.passed).toBe(true);
  });

  it("passes a pin change with the results table changed", () => {
    const result = checkPinChange({
      basePins: base,
      headPins: { ...base, reranking: "model-a-2" },
      changedPaths: ["apps/eval/RESULTS.md"],
      description: "",
    });
    expect(result.passed).toBe(true);
  });

  it("fails a pin change without eval results and names the task and both model ids", () => {
    const result = checkPinChange({
      basePins: base,
      headPins: { ...base, reranking: "model-a-2" },
      changedPaths: ["packages/core/src/ai-tasks.ts", "apps/eval/README.md"],
      description: "Bumps the model.",
    });
    expect(result.passed).toBe(false);
    expect(result.message).toContain("reranking");
    expect(result.message).toContain("model-a-1");
    expect(result.message).toContain("model-a-2");
  });

  it("passes a pin change with the manual merge line", () => {
    const result = checkPinChange({
      basePins: base,
      headPins: { ...base, reranking: "model-a-2" },
      changedPaths: ["packages/core/src/ai-tasks.ts"],
      description: "Provider retires the old model.\n\nmanual merge: provider deprecation, evals follow",
    });
    expect(result.passed).toBe(true);
  });

  it("does not accept a manual merge line without a reason", () => {
    const result = checkPinChange({
      basePins: base,
      headPins: { ...base, reranking: "model-a-2" },
      changedPaths: [],
      description: "manual merge:   ",
    });
    expect(result.passed).toBe(false);
  });

  it("applies the same rule to a new task with a pin", () => {
    const headPins = { ...base, judge: "model-j-1" };
    const failing = checkPinChange({ basePins: base, headPins, changedPaths: [], description: "" });
    expect(failing.passed).toBe(false);
    expect(failing.message).toContain("judge");
    expect(failing.message).toContain("model-j-1");
    const passing = checkPinChange({ basePins: base, headPins, changedPaths: ["apps/eval/baselines/x.json"], description: "" });
    expect(passing.passed).toBe(true);
  });

  it("passes a removed task", () => {
    const result = checkPinChange({ basePins: base, headPins: { reranking: "model-a-1" }, changedPaths: [], description: "" });
    expect(result.passed).toBe(true);
  });

  it("reads the pins of the real registry through its public export", () => {
    const pins = currentPins();
    expect(pins["reranking"]).toMatch(/\S/);
    expect(Object.values(pins).every((model) => !/latest/i.test(model))).toBe(true);
  });
});
