import { describe, expect, it } from "vitest";
import { AI_TASK_IDS, setupValues, startSetup, stepSetup, type AiSetupProviderSpec, type SetupEvent, type SetupState, type SourcePlugin } from "../src/index.js";

/** Obviously not real values. */
const KEY = "placeholder-key";
const OTHER_KEY = "placeholder-other";

function plugin(id: string, official: boolean, credentials: SourcePlugin["credentials"] = []): SourcePlugin {
  return {
    id,
    label: `Source ${id}`,
    kind: "aggregator",
    site: `https://${id}.example`,
    format: "json",
    official,
    terms: { url: `https://${id}.example/terms` },
    credentials,
    requests: () => [],
    parse: () => ({ jobs: [] }),
  };
}

const credential = (id: string, envVar: string, required: boolean) => ({
  id,
  label: `Key ${id}`,
  envVar,
  required,
  howToGetUrl: `https://${id}.example/key`,
  hint: `About ${id}`,
});

const open = plugin("open", true);
const keyed = plugin("keyed", true, [credential("main", "JOB_RADAR_KEYED_API_KEY", true)]);
const unofficial = plugin("unofficial", false, [
  credential("first", "JOB_RADAR_UNOFFICIAL_FIRST_KEY", true),
  credential("second", "JOB_RADAR_UNOFFICIAL_SECOND_KEY", false),
]);
const plugins = [open, keyed, unofficial];

function play(state: SetupState, ...events: SetupEvent[]): SetupState {
  return events.reduce(stepSetup, state);
}

function expectStep<T extends SetupState["step"]>(state: SetupState, step: T): Extract<SetupState, { step: T }> {
  expect(state.step).toBe(step);
  return state as Extract<SetupState, { step: T }>;
}

describe("setup flow", () => {
  it("starts with the official sources chosen and the unofficial ones off", () => {
    const state = expectStep(startSetup(plugins, new Set()), "sources");
    expect(state.sources.map(({ id, official, selected }) => [id, official, selected])).toEqual([
      ["open", true, true],
      ["keyed", true, true],
      ["unofficial", false, false],
    ]);
  });

  it("asks one step per credential of the chosen sources, in order, and ends with a summary", () => {
    let state = play(startSetup(plugins, new Set()), { type: "toggle", id: "unofficial" }, { type: "confirm-sources" });
    const asked: string[] = [];
    while (state.step === "key") {
      asked.push(state.credential.envVar);
      state = play(state, { type: "key", value: "" });
    }
    expect(asked).toEqual(["JOB_RADAR_KEYED_API_KEY", "JOB_RADAR_UNOFFICIAL_FIRST_KEY", "JOB_RADAR_UNOFFICIAL_SECOND_KEY"]);
    expect(state.step).toBe("summary");
  });

  it("goes straight to the summary when no chosen source has a credential", () => {
    const state = play(startSetup(plugins, new Set()), { type: "toggle", id: "keyed" }, { type: "confirm-sources" });
    expectStep(state, "summary");
  });

  it("stays on the source step with a message when every source is switched off", () => {
    const off = play(startSetup([open, keyed], new Set()), { type: "toggle", id: "open" }, { type: "toggle", id: "keyed" }, { type: "confirm-sources" });
    expect(expectStep(off, "sources").message).toBe("Choose at least one source.");
    const again = expectStep(play(off, { type: "toggle", id: "open" }), "sources");
    expect(again.message).toBeUndefined();
    expectStep(play(again, { type: "confirm-sources" }), "summary");
  });

  it("starts with an earlier choice when one is given", () => {
    const state = expectStep(startSetup(plugins, new Set(), new Set(["open", "unofficial"])), "sources");
    expect(state.sources.map(({ id, selected }) => [id, selected])).toEqual([["open", true], ["keyed", false], ["unofficial", true]]);
  });

  it("tests an entered key and moves on when it works", () => {
    const entered = expectStep(
      play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: ` ${KEY} ` }),
      "key",
    );
    expect(entered.phase).toBe("testing");
    expect(entered.value).toBe(KEY);
    const summary = expectStep(play(entered, { type: "test-result", result: "works" }), "summary");
    expect(summary.outcomes).toEqual([
      { sourceId: "keyed", envVar: "JOB_RADAR_KEYED_API_KEY", label: "Key main", result: "saved", tested: "works" },
    ]);
    expect(setupValues(summary)).toEqual({ JOB_RADAR_KEYED_API_KEY: KEY, JOB_RADAR_SOURCES: "keyed" });
  });

  it("lets the user retry, keep or skip a key that failed its test", () => {
    const failed = play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: KEY }, { type: "test-result", result: "failed", message: "HTTP 401" });
    const asking = expectStep(failed, "key");
    expect(asking.phase).toBe("failed");
    expect(asking.message).toBe("HTTP 401");

    const retried = expectStep(play(failed, { type: "retry" }), "key");
    expect(retried.phase).toBe("input");
    expect(retried.value).toBeUndefined();

    expect(setupValues(expectStep(play(failed, { type: "keep" }), "summary"))).toMatchObject({ JOB_RADAR_KEYED_API_KEY: KEY });
    const skipped = expectStep(play(failed, { type: "skip" }), "summary");
    expect(setupValues(skipped)).not.toHaveProperty("JOB_RADAR_KEYED_API_KEY");
  });

  it("saves a key that could not be verified, and says so in the summary", () => {
    const summary = expectStep(
      play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: KEY }, { type: "test-result", result: "unverified" }),
      "summary",
    );
    expect(summary.outcomes[0]).toMatchObject({ result: "saved", tested: "unverified" });
  });

  it("keeps a key that is already set when it is skipped, and does not write it again", () => {
    const state = startSetup([keyed], new Set(["JOB_RADAR_KEYED_API_KEY"]));
    const asked = expectStep(play(state, { type: "confirm-sources" }), "key");
    expect(asked.credential.alreadySet).toBe(true);
    const summary = expectStep(play(asked, { type: "key", value: "" }), "summary");
    expect(summary.outcomes[0]).toMatchObject({ result: "kept" });
    expect(setupValues(summary)).not.toHaveProperty("JOB_RADAR_KEYED_API_KEY");
  });

  it("reports a skipped key that was never set", () => {
    const summary = expectStep(play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: "  " }), "summary");
    expect(summary.outcomes[0]).toMatchObject({ result: "skipped" });
  });

  it("replaces an existing key when a new one is entered and works", () => {
    const summary = expectStep(
      play(
        startSetup([keyed], new Set(["JOB_RADAR_KEYED_API_KEY"])),
        { type: "confirm-sources" },
        { type: "key", value: OTHER_KEY },
        { type: "test-result", result: "works" },
      ),
      "summary",
    );
    expect(setupValues(summary)).toMatchObject({ JOB_RADAR_KEYED_API_KEY: OTHER_KEY });
  });

  it("ignores events that do not fit the current step", () => {
    const sources = startSetup(plugins, new Set());
    expect(play(sources, { type: "key", value: KEY })).toEqual(sources);
    expect(play(sources, { type: "test-result", result: "works" })).toEqual(sources);
    const asking = play(startSetup([keyed], new Set()), { type: "confirm-sources" });
    expect(play(asking, { type: "test-result", result: "works" })).toEqual(asking);
    expect(play(asking, { type: "keep" })).toEqual(asking);
  });

  it("does not put an entered key into the summary outcomes", () => {
    const summary = expectStep(
      play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: KEY }, { type: "test-result", result: "works" }),
      "summary",
    );
    expect(JSON.stringify(summary.outcomes)).not.toContain(KEY);
  });
});

const FULL = { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true };
const providers: AiSetupProviderSpec[] = [
  { id: "anthropic", label: "Anthropic", capabilities: { ...FULL, embeddings: false }, needsKey: true, alreadySet: false },
  { id: "gemini", label: "Gemini", capabilities: FULL, needsKey: true, alreadySet: false },
  { id: "ollama", label: "Ollama", capabilities: { structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false }, needsKey: false, alreadySet: false },
];

/** Starts a flow with the AI step and runs it to the AI step (one source without keys). */
function toAiStep(specs = providers) {
  return expectStep(play(startSetup([open], new Set(), undefined, specs), { type: "confirm-sources" }), "ai");
}

const enable = (...ids: string[]): SetupEvent[] => ids.map((id) => ({ type: "toggle", id }));

describe("setup flow: AI providers step", () => {
  it("is not part of the flow without providers: the terminal goes from the last key straight to the summary", () => {
    expectStep(play(startSetup([open], new Set()), { type: "confirm-sources" }), "summary");
    expectStep(play(startSetup([keyed], new Set()), { type: "confirm-sources" }, { type: "key", value: "" }), "summary");
  });

  it("comes after the source keys and before the summary", () => {
    const afterSources = play(startSetup([keyed], new Set(), undefined, providers), { type: "confirm-sources" });
    expectStep(afterSources, "key");
    const ai = expectStep(play(afterSources, { type: "key", value: "" }), "ai");
    expect(ai.phase).toBe("choose");
    expect(ai.providers.map(({ id, selected }) => [id, selected])).toEqual([["anthropic", false], ["gemini", false], ["ollama", false]]);
  });

  it("skipping the step leaves no AI outcome in the summary", () => {
    const summary = expectStep(play(toAiStep(), { type: "skip-ai" }), "summary");
    expect(summary.ai).toBeUndefined();
  });

  it("asks to choose a provider and keeps the step when none is ticked", () => {
    const state = expectStep(play(toAiStep(), { type: "confirm-providers" }), "ai");
    expect(state.phase).toBe("choose");
    expect(state.problem).toBe("none-chosen");
    expect(expectStep(play(state, ...enable("gemini")), "ai").problem).toBeUndefined();
  });

  it("preselects a provider whose key is already set", () => {
    const state = toAiStep(providers.map((provider) => (provider.id === "gemini" ? { ...provider, alreadySet: true } : provider)));
    expect(state.providers.filter(({ selected }) => selected).map(({ id }) => id)).toEqual(["gemini"]);
  });

  it("one provider with a tested key ends in that provider's preset with every task configured", () => {
    const state = expectStep(
      play(toAiStep(), ...enable("anthropic"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "works" }),
      "ai",
    );
    expect(state.phase).toBe("preset");
    expect(state.preset).toBe("anthropic-only");
    const summary = expectStep(play(state, { type: "confirm-preset" }), "summary");
    const ai = summary.ai!;
    expect(ai.keys).toEqual({ anthropic: KEY });
    expect(ai.providers).toEqual([{ id: "anthropic", label: "Anthropic", key: "saved", tested: "works" }]);
    expect(Object.keys(ai.result.settings).sort()).toEqual([...AI_TASK_IDS].sort());
    // Every task has a provider the user has; the judge is off, and the reason says why.
    expect(Object.values(ai.result.settings).every(({ provider }) => provider === "anthropic" || provider === "browser")).toBe(true);
    expect(ai.result.disabled.map(({ task }) => task)).toEqual(["judge"]);
    expect(ai.result.disabled[0]?.reason).toMatch(/second family/);
  });

  it("a provider with fewer capabilities has the tasks it cannot do switched off, with the reason", () => {
    const summary = expectStep(
      play(toAiStep(), ...enable("ollama"), { type: "confirm-providers" }, { type: "confirm-preset" }),
      "summary",
    );
    const ai = summary.ai!;
    expect(ai.preset).toBe("ollama-only");
    expect(ai.providers).toEqual([{ id: "ollama", label: "Ollama", key: "none-needed" }]);
    expect(ai.keys).toEqual({});
    expect(ai.result.disabled.map(({ task }) => task).sort()).toEqual(["judge", "research"]);
    expect(ai.result.disabled.find(({ task }) => task === "research")?.reason).toMatch(/web search/);
    expect(ai.result.settings.research.enabled).toBe(false);
    expect(ai.result.settings["cv-extraction"]).toMatchObject({ provider: "ollama", enabled: true });
  });

  it("two providers give the several preset, with the second family as judge", () => {
    const state = expectStep(
      play(toAiStep(), ...enable("anthropic", "gemini"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "works" }, { type: "key", value: OTHER_KEY }, { type: "test-result", result: "unverified" }),
      "ai",
    );
    expect(state.preset).toBe("several");
    const summary = expectStep(play(state, { type: "confirm-preset" }), "summary");
    expect(summary.ai?.result.settings.judge).toMatchObject({ provider: "gemini", enabled: true });
    expect(summary.ai?.result.disabled).toEqual([]);
    expect(summary.ai?.keys).toEqual({ anthropic: KEY, gemini: OTHER_KEY });
  });

  it("another preset can be chosen before accepting; a provider it needs but the user lacks is reported", () => {
    const state = expectStep(
      play(toAiStep(), ...enable("anthropic"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "works" }, { type: "choose-preset", preset: "gemini-only" }),
      "ai",
    );
    expect(state.preset).toBe("gemini-only");
    expect(state.result?.disabled.find(({ task }) => task === "reranking")?.reason).toBe("Gemini is not set up");
    const summary = expectStep(play(state, { type: "choose-preset", preset: "anthropic-only" }, { type: "confirm-preset" }), "summary");
    expect(summary.ai?.preset).toBe("anthropic-only");
  });

  it("confirming the preset with keepTasks marks the outcome so the owner leaves the task settings alone", () => {
    const state = play(toAiStep(), ...enable("anthropic"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "works" });
    expect(expectStep(play(state, { type: "confirm-preset" }), "summary").ai?.keepTasks).toBeUndefined();
    expect(expectStep(play(state, { type: "confirm-preset", keepTasks: true }), "summary").ai?.keepTasks).toBe(true);
  });

  it("a skipped key leaves the provider out; a kept key counts", () => {
    const set = providers.map((provider) => (provider.id === "gemini" ? { ...provider, alreadySet: true } : provider));
    const state = expectStep(
      play(toAiStep(set), ...enable("anthropic"), { type: "confirm-providers" }, { type: "key", value: "" }, { type: "key", value: "" }),
      "ai",
    );
    expect(state.outcomes.map(({ id, key }) => [id, key])).toEqual([["anthropic", "skipped"], ["gemini", "kept"]]);
    expect(state.preset).toBe("gemini-only");
  });

  it("goes back to the choice when no chosen provider has a key", () => {
    const state = expectStep(play(toAiStep(), ...enable("gemini"), { type: "confirm-providers" }, { type: "key", value: "" }), "ai");
    expect(state.phase).toBe("choose");
    expect(state.problem).toBe("no-key");
    expect(state.providers.find(({ id }) => id === "gemini")?.selected).toBe(true);
  });

  it("a failed key test can be retried, kept or skipped", () => {
    const failed = play(toAiStep(), ...enable("gemini"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "failed", message: "rejected" });
    expect(expectStep(failed, "ai").phase).toBe("failed");
    expect(expectStep(play(failed, { type: "retry" }), "ai").phase).toBe("key");
    const kept = expectStep(play(failed, { type: "keep" }, { type: "confirm-preset" }), "summary");
    expect(kept.ai?.providers).toEqual([{ id: "gemini", label: "Gemini", key: "saved", tested: "failed" }]);
    expect(kept.ai?.keys).toEqual({ gemini: KEY });
    const skipped = expectStep(play(failed, { type: "skip" }), "ai");
    expect(skipped.phase).toBe("choose");
  });

  it("holds no key in the state outside the entered keys, and the sources' environment values stay free of AI keys", () => {
    const summary = expectStep(
      play(toAiStep(), ...enable("gemini"), { type: "confirm-providers" }, { type: "key", value: KEY }, { type: "test-result", result: "works" }, { type: "confirm-preset" }),
      "summary",
    );
    expect(JSON.stringify(summary.outcomes)).not.toContain(KEY);
    expect(JSON.stringify(setupValues(summary))).not.toContain(KEY);
    expect(JSON.stringify(summary.ai?.result)).not.toContain(KEY);
    expect(JSON.stringify(summary.ai?.providers)).not.toContain(KEY);
  });

  it("ignores events that do not fit the phase", () => {
    const choose = toAiStep();
    expect(play(choose, { type: "key", value: KEY })).toEqual(choose);
    expect(play(choose, { type: "confirm-preset" })).toEqual(choose);
    const preset = play(toAiStep(), ...enable("ollama"), { type: "confirm-providers" });
    expect(play(preset, { type: "toggle", id: "ollama" })).toEqual(preset);
    expect(play(preset, { type: "key", value: KEY })).toEqual(preset);
    // Leaving after keys were entered would drop them, so the preset phase cannot be skipped.
    expect(play(preset, { type: "skip-ai" })).toEqual(preset);
  });
});
