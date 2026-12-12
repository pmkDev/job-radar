import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applicationFor,
  applicationOutcome,
  exportOutcomes,
  JobRadarError,
  OUTCOME_CLASSES,
  OUTCOME_SCHEMA_VERSION,
  parseApplicationDataset,
  parseOutcomeDatasetText,
  serializeOutcomeDataset,
  withEventAdded,
  type Application,
  type PostingSnapshot,
} from "@job-radar/core";

const posting: Omit<PostingSnapshot, "text"> = {
  id: "fakeboard:p1",
  sourceId: "fakeboard",
  source: "Fake Board",
  company: "Acme Widgets",
  title: "Platform Engineer",
  locations: ["Berlin"],
  workModel: "hybrid",
  remote: false,
  url: "https://fakeboard.invalid/p1",
};

const TODAY = "2026-12-12";
const PERIOD = 30;

/** An invented application on `appliedOn` with the events `after` as `[kind, day]` pairs. */
function application(after: ReadonlyArray<readonly [Application["events"][number]["kind"], string]> = [], fields: { id?: string; variantId?: string | null; appliedOn?: string } = {}): Application {
  const appliedOn = fields.appliedOn ?? "2026-10-01";
  const id = fields.id ?? posting.id;
  const variantId = fields.variantId === null ? undefined : (fields.variantId ?? "backend");
  let current = applicationFor({ snapshot: { ...posting, id }, text: "Build the platform.", variantId, appliedOn });
  for (const [kind, on] of after) current = withEventAdded(current, { kind, on });
  return { ...current, notes: "Invented note: the call with the team lead went well." };
}

const history = parseApplicationDataset(JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/application-history.json", import.meta.url)), "utf8"))).applications;

describe("applicationOutcome", () => {
  it.each([
    ["an offer", [["acknowledged", "2026-10-03"], ["invitation", "2026-10-08"], ["offer", "2026-10-20"]], "offer"],
    ["an invitation", [["invitation", "2026-10-08"]], "invited"],
    ["an interview without a recorded invitation", [["interview", "2026-10-08"]], "invited"],
    ["an invitation followed by a rejection (the posting led to an invitation)", [["invitation", "2026-10-08"], ["rejection", "2026-10-20"]], "invited"],
    ["a rejection", [["rejection", "2026-10-12"]], "rejected"],
    ["only an acknowledgement, long ago", [["acknowledged", "2026-10-03"]], "no-answer"],
    ["no news at all, long ago", [], "no-answer"],
  ] as const)("is %s", (_name, events, outcome) => {
    expect(applicationOutcome(application(events), TODAY, PERIOD)).toBe(outcome);
  });

  it.each([
    ["no news yet, recently applied", [], "2026-12-05"],
    ["only an acknowledgement, recently", [["acknowledged", "2026-12-08"]], "2026-12-05"],
    ["an acknowledgement exactly at the end of the period", [["acknowledged", "2026-11-12"]], "2026-11-10"],
  ] as const)("is pending for %s", (_name, events, appliedOn) => {
    expect(applicationOutcome(application(events, { appliedOn }), TODAY, PERIOD)).toBe("pending");
  });

  it("follows the period: the same silence is pending with a longer period", () => {
    const silent = application([["acknowledged", "2026-10-03"]]);
    expect(applicationOutcome(silent, TODAY, PERIOD)).toBe("no-answer");
    expect(applicationOutcome(silent, TODAY, 90)).toBe("pending");
  });

  it("refuses a period that is not a positive whole number", () => {
    expect(() => applicationOutcome(application(), TODAY, 0)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("exportOutcomes", () => {
  it("holds the variant, the outcome and the frozen posting of each finished application, and nothing else", () => {
    const { dataset } = exportOutcomes([application([["invitation", "2026-10-08"]])], TODAY, PERIOD);
    expect(dataset).toEqual({
      schemaVersion: OUTCOME_SCHEMA_VERSION,
      outcomes: [{ variantId: "backend", outcome: "invited", snapshot: { ...posting, text: "Build the platform." } }],
    });
    const text = serializeOutcomeDataset(dataset);
    for (const leaked of ["Invented note", "notes", "events", "appliedOn", "cvVersionId", "textMissing"]) expect(text).not.toContain(leaked);
  });

  it("leaves out applications that are still pending, and counts them", () => {
    const { dataset, excluded } = exportOutcomes([application([], { appliedOn: "2026-12-05", id: "fakeboard:new" }), application([["rejection", "2026-10-12"]])], TODAY, PERIOD);
    expect(dataset.outcomes.map((entry) => entry.snapshot.id)).toEqual(["fakeboard:p1"]);
    expect(excluded).toEqual({ pending: 1, withoutVariant: 0, duplicate: 0 });
  });

  it("leaves out applications without a role variant, which no ranking could be measured for, and counts them", () => {
    const { dataset, excluded } = exportOutcomes([application([["rejection", "2026-10-12"]], { variantId: null })], TODAY, PERIOD);
    expect(dataset.outcomes).toEqual([]);
    expect(excluded).toEqual({ pending: 0, withoutVariant: 1, duplicate: 0 });
  });

  it("keeps the latest application when one posting was applied for twice with the same variant", () => {
    const earlier = { ...application([["rejection", "2026-08-10"]], { appliedOn: "2026-08-01" }), id: "history:earlier" };
    const later = application([["invitation", "2026-10-08"]], { id: "fakeboard:p1", appliedOn: "2026-10-01" });
    const { dataset, excluded } = exportOutcomes([earlier, later], TODAY, PERIOD);
    expect(dataset.outcomes.map((entry) => entry.outcome)).toEqual(["invited"]);
    expect(excluded.duplicate).toBe(1);
  });

  it("does not depend on the order the applications come in", () => {
    const forward = exportOutcomes(history, TODAY, PERIOD);
    const backward = exportOutcomes([...history].reverse(), TODAY, PERIOD);
    expect(backward).toEqual(forward);
  });

  it("exports the invented history: finished applications by outcome class, the rest counted as left out", () => {
    const { dataset, excluded } = exportOutcomes(history, TODAY, PERIOD);
    const count = (outcome: string) => dataset.outcomes.filter((entry) => entry.outcome === outcome).length;
    expect(Object.fromEntries(OUTCOME_CLASSES.map((outcome) => [outcome, count(outcome)]))).toEqual({ offer: 2, invited: 9, rejected: 13, "no-answer": 14 });
    expect(excluded).toEqual({ pending: 3, withoutVariant: 1, duplicate: 1 });
    expect(history).toHaveLength(dataset.outcomes.length + 5);
  });

  it("writes no note of the invented history", () => {
    const text = serializeOutcomeDataset(exportOutcomes(history, TODAY, PERIOD).dataset);
    expect(text).not.toContain("Invented note");
  });

  it("refuses a day that is not one", () => {
    expect(() => exportOutcomes(history, "soon", PERIOD)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("the outcome dataset file", () => {
  const exported = serializeOutcomeDataset(exportOutcomes(history, TODAY, PERIOD).dataset);

  it("reads back what it wrote", () => {
    expect(parseOutcomeDatasetText(exported)).toEqual(exportOutcomes(history, TODAY, PERIOD).dataset);
  });

  const rejection = (action: () => unknown) => {
    try {
      action();
    } catch (error) {
      return error instanceof JobRadarError ? { code: error.code, message: error.message } : error;
    }
    return undefined;
  };

  it.each([
    ["text that is no JSON", "{ nope"],
    ["a newer format", JSON.stringify({ schemaVersion: 2, outcomes: [] })],
    ["an unknown outcome class", JSON.stringify({ schemaVersion: 1, outcomes: [{ variantId: "a", outcome: "pending", snapshot: { ...posting, text: "t" } }] })],
    ["a field that holds notes", JSON.stringify({ schemaVersion: 1, outcomes: [{ variantId: "a", outcome: "invited", notes: "private", snapshot: { ...posting, text: "t" } }] })],
    ["a second entry for one posting and variant", JSON.stringify({ schemaVersion: 1, outcomes: [1, 2].map(() => ({ variantId: "a", outcome: "invited", snapshot: { ...posting, text: "t" } })) })],
  ])("refuses %s with INVALID_APPLICATION", (_name, text) => {
    expect(rejection(() => parseOutcomeDatasetText(text))).toMatchObject({ code: "INVALID_APPLICATION" });
  });
});
