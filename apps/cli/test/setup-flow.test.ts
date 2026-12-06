import { describe, expect, it } from "vitest";
import type { SourcePlugin } from "@job-radar/core";
import { setupValues, startSetup, stepSetup, type SetupEvent, type SetupState } from "../src/setup-flow.js";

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
