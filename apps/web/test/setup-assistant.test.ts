import { describe, expect, it } from "vitest";
import { assistantResult, stageOf, startAssistant, stepAssistant, type AssistantEvent, type AssistantState } from "../src/setup-assistant.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY, keyedAggregator } from "./support/keyed-plugin.js";

const board = fakeBoard("fakeboard", "Fake Board");
const unofficial = fakeBoard("shady", "Shady Board", { official: false });
const keyed = keyedAggregator("keyed", "Keyed");
const plugins = [board, unofficial, keyed];
const VAR = "JOB_RADAR_KEYED_API_KEY";

function run(state: AssistantState, ...events: AssistantEvent[]): AssistantState {
  return events.reduce(stepAssistant, state);
}

describe("setup assistant", () => {
  it("starts with the official sources on and the unofficial ones off", () => {
    const { flow } = startAssistant(plugins, new Set());
    expect(flow.step === "sources" && flow.sources.map(({ id, selected }) => [id, selected])).toEqual([
      ["fakeboard", true],
      ["shady", false],
      ["keyed", true],
    ]);
  });

  it("skips a key: nothing is entered and the other sources stay usable", () => {
    const state = run(startAssistant(plugins, new Set()), { type: "confirm-sources" }, { type: "key", value: "" });
    expect(stageOf(state)).toBe("companies");
    const done = run(state, { type: "skip-companies" });
    expect(assistantResult(done)).toEqual({ selected: ["fakeboard", "keyed"], entered: {} });
  });

  it("saves a key whose test works", () => {
    const state = run(startAssistant(plugins, new Set()), { type: "confirm-sources" }, { type: "key", value: KEY });
    expect(stageOf(state)).toBe("key");
    const done = run(state, { type: "test-result", result: "works" }, { type: "skip-companies" });
    expect(assistantResult(done)?.entered).toEqual({ [VAR]: KEY });
    expect(done.flow.step === "summary" && done.flow.outcomes).toEqual([{ sourceId: "keyed", envVar: VAR, label: "Keyed key", result: "saved", tested: "works" }]);
  });

  it("offers retry, keep and skip after a failed test", () => {
    const failed = run(startAssistant(plugins, new Set()), { type: "confirm-sources" }, { type: "key", value: KEY }, { type: "test-result", result: "failed", message: "HTTP 401" });
    expect(failed.flow.step === "key" && failed.flow.phase).toBe("failed");

    const retried = run(failed, { type: "retry" });
    expect(retried.flow.step === "key" && retried.flow.phase).toBe("input");

    const kept = run(failed, { type: "keep" }, { type: "skip-companies" });
    expect(assistantResult(kept)?.entered).toEqual({ [VAR]: KEY });

    const skipped = run(failed, { type: "skip" }, { type: "skip-companies" });
    expect(assistantResult(skipped)?.entered).toEqual({});
  });

  it("keeps a saved key when it is skipped", () => {
    const state = run(startAssistant(plugins, new Set([VAR])), { type: "confirm-sources" }, { type: "key", value: "" }, { type: "skip-companies" });
    expect(state.flow.step === "summary" && state.flow.outcomes[0]?.result).toBe("kept");
    expect(assistantResult(state)?.entered).toEqual({});
  });

  it("asks for the company import before the summary, and the summary has no result until it is done", () => {
    const atCompanies = run(startAssistant(plugins, new Set()), { type: "toggle", id: "keyed" }, { type: "confirm-sources" });
    expect(stageOf(atCompanies)).toBe("companies");
    expect(assistantResult(atCompanies)).toBeUndefined();
    const imported = run(atCompanies, { type: "import-companies", added: 2, skipped: 1 });
    expect(stageOf(imported)).toBe("summary");
    expect(imported.imported).toEqual({ added: 2, skipped: 1 });
  });

  it("ignores events that do not fit the step", () => {
    const start = startAssistant(plugins, new Set());
    expect(run(start, { type: "skip-companies" })).toBe(start);
    expect(run(start, { type: "key", value: KEY })).toEqual(start);
  });

  it("has the AI providers step between the keys and the company import when it is given providers", () => {
    const providers = [{ id: "ollama" as const, label: "Ollama", capabilities: { structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false }, needsKey: false, alreadySet: false }];
    const atAi = run(startAssistant([board], new Set(), undefined, providers), { type: "confirm-sources" });
    expect(stageOf(atAi)).toBe("ai");
    expect(assistantResult(atAi)).toBeUndefined();
    const atPreset = run(atAi, { type: "toggle", id: "ollama" }, { type: "confirm-providers" }, { type: "confirm-preset" });
    expect(stageOf(atPreset)).toBe("companies");
    const done = run(atPreset, { type: "skip-companies" });
    expect(assistantResult(done)?.ai?.preset).toBe("ollama-only");
    expect(assistantResult(run(atAi, { type: "skip-ai" }, { type: "skip-companies" }))?.ai).toBeUndefined();
  });

  it("has no AI step without providers", () => {
    expect(stageOf(run(startAssistant([board], new Set()), { type: "confirm-sources" }))).toBe("companies");
  });
});
