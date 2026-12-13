import { describe, expect, it } from "vitest";
import {
  AI_PRESET_IDS,
  AI_PRICES,
  AI_PROVIDERS,
  AI_TASK_IDS,
  applyAiPreset,
  defaultAiTaskSettings,
  modelFamily,
  sameFamilyWarning,
  suggestedAiModel,
  unpinnedModelProblem,
  type AiAvailability,
  type AiPresetId,
  type AiTaskId,
} from "@job-radar/core";

const ANTHROPIC = { structuredOutput: true, pdfInput: true, embeddings: false, webSearch: true };
const GEMINI = { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true };
const OLLAMA = { structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false };
const ALL: AiAvailability = { anthropic: ANTHROPIC, gemini: GEMINI, ollama: OLLAMA };

function assignment(preset: AiPresetId, available: AiAvailability): Record<string, string> {
  const { settings } = applyAiPreset(preset, available);
  return Object.fromEntries(AI_TASK_IDS.map((task) => [task, settings[task].enabled ? `${settings[task].provider}/${settings[task].model}` : "off"]));
}

describe("applyAiPreset", () => {
  it("Anthropic only: Haiku for reranking, Sonnet for the rest, browser embeddings, judge off", () => {
    const result = applyAiPreset("anthropic-only", { anthropic: ANTHROPIC });
    expect(assignment("anthropic-only", { anthropic: ANTHROPIC })).toEqual({
      "cv-extraction": "anthropic/claude-sonnet-5-5",
      embedding: "browser/Xenova/multilingual-e5-small",
      reranking: "anthropic/claude-haiku-5-5",
      explanation: "anthropic/claude-sonnet-5-5",
      judge: "off",
      research: "anthropic/claude-sonnet-5-5",
      "mail-classification": "anthropic/claude-haiku-5-5",
      "rejection-summary": "anthropic/claude-sonnet-5-5",
      "cv-generation": "anthropic/claude-sonnet-5-5",
    });
    expect(result.disabled).toEqual([{ task: "judge", reason: expect.stringContaining("second family") }]);
    expect(result.warnings).toEqual([]);
  });

  it("Gemini only: Flash only, no Pro, Gemini embeddings, search grounding, judge off", () => {
    const assigned = assignment("gemini-only", { gemini: GEMINI });
    expect(assigned.reranking).toBe("gemini/gemini-3.5-flash");
    expect(assigned.explanation).toBe("gemini/gemini-3.5-flash");
    expect(assigned.embedding).toBe("gemini/gemini-embedding-2");
    expect(assigned.research).toBe("gemini/gemini-3.5-flash");
    expect(assigned.judge).toBe("off");
  });

  it("Ollama only: local models, and research and judge off with their reasons", () => {
    const result = applyAiPreset("ollama-only", { ollama: OLLAMA });
    expect(assignment("ollama-only", { ollama: OLLAMA })).toEqual({
      "cv-extraction": "ollama/qwen3:14b",
      embedding: "ollama/nomic-embed-text:v1.5",
      reranking: "ollama/qwen3:14b",
      explanation: "ollama/qwen3:14b",
      judge: "off",
      research: "off",
      "mail-classification": "ollama/qwen3:14b",
      "rejection-summary": "ollama/qwen3:14b",
      "cv-generation": "ollama/qwen3:14b",
    });
    expect(result.disabled).toEqual([
      { task: "judge", reason: expect.stringContaining("second family") },
      { task: "research", reason: "Ollama has no web search, which employer research needs" },
    ]);
  });

  it("Several: Anthropic defaults, Gemini as judge, Ollama for embeddings", () => {
    const result = applyAiPreset("several", ALL);
    expect(assignment("several", ALL)).toEqual({
      "cv-extraction": "anthropic/claude-sonnet-5-5",
      embedding: "ollama/nomic-embed-text:v1.5",
      reranking: "anthropic/claude-haiku-5-5",
      explanation: "anthropic/claude-sonnet-5-5",
      judge: "gemini/gemini-3.5-flash",
      research: "anthropic/claude-sonnet-5-5",
      "mail-classification": "anthropic/claude-haiku-5-5",
      "rejection-summary": "anthropic/claude-sonnet-5-5",
      "cv-generation": "anthropic/claude-sonnet-5-5",
    });
    expect(result.disabled).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("Several without Ollama falls back to browser embeddings; with only Anthropic the judge is off", () => {
    expect(assignment("several", { anthropic: ANTHROPIC, gemini: GEMINI }).embedding).toBe("browser/Xenova/multilingual-e5-small");
    const onlyAnthropic = applyAiPreset("several", { anthropic: ANTHROPIC });
    expect(onlyAnthropic.settings.judge.enabled).toBe(false);
    expect(onlyAnthropic.disabled.map((entry) => entry.task)).toEqual(["judge"]);
  });

  it("Several with Gemini and Ollama uses Gemini for the base tasks and gets a local judge", () => {
    const assigned = assignment("several", { gemini: GEMINI, ollama: OLLAMA });
    expect(assigned.explanation).toBe("gemini/gemini-3.5-flash");
    expect(assigned.embedding).toBe("ollama/nomic-embed-text:v1.5");
    expect(assigned.judge).toBe("ollama/qwen3:14b");
  });

  it("Several with Anthropic and Ollama gets a local judge", () => {
    const result = applyAiPreset("several", { anthropic: ANTHROPIC, ollama: OLLAMA });
    expect(result.settings.judge).toMatchObject({ provider: "ollama", model: "qwen3:14b", enabled: true });
    expect(result.disabled).toEqual([]);
  });

  it("a switched-off judge keeps the provider of the preset, not the registry default", () => {
    expect(applyAiPreset("anthropic-only", { anthropic: ANTHROPIC }).settings.judge).toMatchObject({ provider: "anthropic", enabled: false });
    expect(applyAiPreset("gemini-only", { gemini: GEMINI }).settings.judge).toMatchObject({ provider: "gemini", model: "gemini-3.5-flash", enabled: false });
    expect(applyAiPreset("ollama-only", { ollama: OLLAMA }).settings.judge).toMatchObject({ provider: "ollama", enabled: false });
    expect(applyAiPreset("several", { anthropic: ANTHROPIC }).settings.judge).toMatchObject({ provider: "anthropic", enabled: false });
  });

  it("never pins a Pro model in a preset", () => {
    for (const preset of AI_PRESET_IDS) {
      for (const setting of Object.values(applyAiPreset(preset, ALL).settings)) expect(setting.model).not.toMatch(/pro/i);
    }
  });

  it("switches a task off when the chosen provider lacks the capability, and says which", () => {
    const noSearch = applyAiPreset("anthropic-only", { anthropic: { ...ANTHROPIC, webSearch: false } });
    expect(noSearch.settings.research.enabled).toBe(false);
    expect(noSearch.disabled).toContainEqual({ task: "research", reason: "Anthropic has no web search, which employer research needs" });
  });

  it("switches every task off with a reason when the preset's provider is not set up", () => {
    const result = applyAiPreset("gemini-only", {});
    expect(result.disabled.map((entry) => entry.task).sort()).toEqual([...AI_TASK_IDS].sort());
    expect(result.disabled.find((entry) => entry.task === "reranking")?.reason).toBe("Gemini is not set up");
    expect(applyAiPreset("several", {}).disabled.find((entry) => entry.task === "reranking")?.reason).toBe("No AI provider is set up");
    expect(applyAiPreset("several", {}).settings.embedding).toMatchObject({ provider: "browser", enabled: true });
  });

  it("keeps the cost limit of every task in the registry", () => {
    const { settings } = applyAiPreset("anthropic-only", { anthropic: ANTHROPIC });
    for (const task of AI_TASK_IDS) expect(settings[task].costLimitUsd).toBe(defaultAiTaskSettings()[task].costLimitUsd);
  });
});

describe("pinned models", () => {
  const settingsOfEveryPreset = AI_PRESET_IDS.flatMap((preset) => Object.entries(applyAiPreset(preset, ALL).settings));
  const everySetting = [...settingsOfEveryPreset, ...Object.entries(defaultAiTaskSettings())] as [AiTaskId, ReturnType<typeof defaultAiTaskSettings>[AiTaskId]][];

  it("are fixed versions in every preset and in the defaults", () => {
    for (const [task, setting] of everySetting) {
      expect(unpinnedModelProblem(setting.provider, setting.model), `${task}: ${setting.model}`).toBeUndefined();
    }
  });

  it("have a price in the table unless they run in the browser, and local models are priced 0", () => {
    for (const [task, setting] of everySetting) {
      if (setting.provider === "browser") continue;
      if (AI_PROVIDERS[setting.provider].local) expect(AI_PRICES[setting.model], `${task}: ${setting.model}`).toMatchObject({ inputPerMillion: 0, outputPerMillion: 0 });
      expect(Object.hasOwn(AI_PRICES, setting.model), `${task}: ${setting.model}`).toBe(true);
    }
  });

  it("rejects ids that mean latest", () => {
    expect(unpinnedModelProblem("anthropic", "claude-sonnet-latest")).toContain("not a fixed version");
    expect(unpinnedModelProblem("ollama", "qwen3")).toContain("no tag");
    expect(unpinnedModelProblem("ollama", "qwen3:latest")).toContain("not a fixed version");
    expect(unpinnedModelProblem("ollama", "")).toBeDefined();
  });
});

describe("sameFamilyWarning", () => {
  const base = applyAiPreset("several", ALL).settings;

  it("warns when judge and explanation are on and share a family", () => {
    const settings = { ...base, judge: { ...base.judge, provider: "anthropic", model: "claude-haiku-5-5" } } as const;
    expect(sameFamilyWarning(settings)).toContain("same model family (claude)");
  });

  it("does not warn for different families", () => {
    expect(sameFamilyWarning(base)).toBeUndefined();
  });

  it("does not warn when the judge or the explanation is off", () => {
    const sameFamily = { ...base.judge, provider: "anthropic", model: "claude-haiku-5-5" } as const;
    expect(sameFamilyWarning({ ...base, judge: { ...sameFamily, enabled: false } })).toBeUndefined();
    expect(sameFamilyWarning({ ...base, judge: sameFamily, explanation: { ...base.explanation, enabled: false } })).toBeUndefined();
  });

  it("derives the family from the model id", () => {
    expect(modelFamily("claude-sonnet-5-5")).toBe("claude");
    expect(modelFamily("gemini-2.5-pro")).toBe("gemini");
    expect(modelFamily("qwen3:14b")).toBe("qwen");
  });
});

describe("suggestedAiModel", () => {
  it("gives the model a preset would give, so that moving a task keeps it pinned", () => {
    for (const provider of ["anthropic", "gemini", "ollama"] as const) {
      const { settings } = applyAiPreset(`${provider}-only`, { [provider]: { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true } });
      expect(suggestedAiModel("reranking", provider)).toBe(settings.reranking.model);
    }
  });

  it("has no model where a provider cannot do the task", () => {
    expect(suggestedAiModel("embedding", "anthropic")).toBeUndefined();
    expect(suggestedAiModel("reranking", "browser")).toBeUndefined();
    expect(suggestedAiModel("embedding", "browser")).toMatch(/e5/);
  });
});
