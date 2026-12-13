import { AI_TASK_IDS } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { AI_CALLS } from "../src/ai-calls.js";

describe("the task and prompt version of the web app's AI calls", () => {
  it("names a registry task for every call, and a prompt version for every call that has a prompt", () => {
    for (const [name, call] of Object.entries(AI_CALLS)) {
      expect(AI_TASK_IDS, name).toContain(call.task);
      if ("promptVersion" in call) expect(call.promptVersion, name).toMatch(/^[a-z-]+@\d+$/);
    }
    expect(AI_CALLS.embedding).not.toHaveProperty("promptVersion");
  });

  it("covers every task the app calls through a provider except the ones that only run in the eval", () => {
    const covered = new Set(Object.values(AI_CALLS).map((call) => call.task));
    expect([...covered].sort()).toEqual(["cv-extraction", "cv-generation", "embedding", "explanation", "judge", "mail-classification", "rejection-summary", "reranking", "research"]);
  });
});
