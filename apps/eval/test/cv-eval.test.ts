import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CV_ANSWER_SCHEMA_VERSION, CV_PROMPT_VERSION } from "@job-radar/core";
import { loadCvDataset, parseCvCasesText, type CvEvalDataset } from "../src/cv-dataset.js";
import { evaluateCvs, FAKE_CV_MODEL } from "../src/cv-eval.js";
import type { CvRunRecord } from "../src/cv-record.js";
import { cvThresholdFailures, parseCvThresholdsText } from "../src/cv-thresholds.js";
import { GOLDEN_CV_DATASET, GOLDEN_CV_THRESHOLDS } from "../src/cv-task.js";
import { runEval } from "../src/eval.js";
import { runResultsTable } from "../src/results-table.js";

const golden = loadCvDataset(GOLDEN_CV_DATASET);
const thresholds = parseCvThresholdsText(readFileSync(GOLDEN_CV_THRESHOLDS, "utf8"));
const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-cv-eval-"));

/** The golden dataset with the answer of one case replaced. */
const withAnswer = (id: string, answer: Record<string, unknown>): CvEvalDataset => ({ ...golden, cases: golden.cases.map((entry) => (entry.id === id ? { ...entry, answer } : entry)) });

async function run(args: string[], recordDirectory = temporary()) {
  let out = "";
  let err = "";
  const code = await runEval(args, { stdout: (text) => (out += text), stderr: (text) => (err += text), now: () => new Date("2026-01-02T03:04:05.000Z"), recordDirectory });
  return { code, out, err, recordDirectory };
}

describe("the CV task on the invented CV dataset", () => {
  it("has a German and an English posting and one control line", () => {
    expect(golden.cases.map((entry) => entry.id)).toEqual(["cv-01", "cv-02", "cv-control"]);
    expect(golden.cases.filter((entry) => entry.control).map((entry) => entry.id)).toEqual(["cv-control"]);
  });

  it("finds no unsupported line in the measured CVs, passes every ATS rule and keeps the committed thresholds", async () => {
    const result = await evaluateCvs(golden);
    expect(result).toMatchObject({ model: FAKE_CV_MODEL, promptVersion: CV_PROMPT_VERSION, answerSchemaVersion: CV_ANSWER_SCHEMA_VERSION, requests: 3 });
    expect(result.overall.cvs).toBe(2);
    expect(result.overall.lines).toMatchObject({ total: 12, unsupported: 0, unsupportedShare: 0 });
    expect(result.overall.atsRules.map(({ rule, passed, cvs }) => [rule, passed, cvs])).toEqual([
      ["single-column", 2, 2],
      ["standard-headings", 2, 2],
      ["extractable-text", 2, 2],
      ["reading-order", 2, 2],
    ]);
    expect(result.variants.map((entry) => entry.variantId)).toEqual(["platform", "data"]);
    // The English CV names Kubernetes and TypeScript but not Terraform; the German one names all three terms.
    expect(result.variants[0]?.result.keywordCoverage).toEqual({ meanPercent: 66.7, cvs: 1 });
    expect(result.variants[1]?.result.keywordCoverage).toEqual({ meanPercent: 100, cvs: 1 });
    expect(result.overall.keywordCoverage).toEqual({ meanPercent: 83.4, cvs: 2 });
    expect(cvThresholdFailures(result, thresholds)).toEqual([]);
  });

  it("catches the deliberately unsupported control line without counting it in the share", async () => {
    const result = await evaluateCvs(golden);
    expect(result.controls).toEqual({ cases: 1, caught: 1 });
    expect(result.overall.lines.unsupported).toBe(0);
  });

  it("reports a failure when the control line is not caught", async () => {
    const answer = { sections: [{ kind: "skills", lines: [{ text: "Kubernetes", factIds: ["skill-kubernetes"] }] }] };
    const result = await evaluateCvs(withAnswer("cv-control", answer));
    expect(result.controls).toEqual({ cases: 1, caught: 0 });
    expect(cvThresholdFailures(result, thresholds).join("\n")).toContain("caught 0 of 1 control cases");
  });

  it("fails the threshold when a measured CV has an unsupported line", async () => {
    const answer = { sections: [{ kind: "skills", lines: [{ text: "Kubernetes, TypeScript", factIds: ["skill-kubernetes"] }] }] };
    const result = await evaluateCvs(withAnswer("cv-01", answer));
    expect(result.overall.lines).toMatchObject({ total: 7, unsupported: 1, unsupportedShare: 1 / 7 });
    expect(result.variants[0]?.result.lines.unsupported).toBe(1);
    expect(cvThresholdFailures(result, thresholds).join("\n")).toContain("the unsupported-line share 0.1429 is above the threshold 0");
  });

  it("fails an ATS rule for a line with a column gap", async () => {
    const answer = { sections: [{ kind: "skills", lines: [{ text: "Kubernetes\tTypeScript", factIds: ["skill-kubernetes", "skill-typescript"] }] }] };
    const result = await evaluateCvs(withAnswer("cv-01", answer));
    expect(result.overall.atsRules.find((entry) => entry.rule === "single-column")).toMatchObject({ passed: 1, cvs: 2 });
    expect(cvThresholdFailures(result, thresholds).join("\n")).toContain("ATS rule single-column passed for 1 of 2 CVs");
  });

  it("rejects invalid cases and thresholds", () => {
    expect(() => parseCvCasesText("{", golden.profile)).toThrow(/not valid JSON/);
    expect(() => parseCvCasesText(JSON.stringify({ schemaVersion: 1, cases: [{ id: "a", variantId: "nope" }] }), golden.profile)).toThrow(/no variant "nope"/);
    expect(() => parseCvThresholdsText(JSON.stringify({ task: "cv", unsupportedShareMax: 2, atsRulePassRateMin: 1, keywordCoverageMin: 0 }))).toThrow(/unsupportedShareMax/);
  });
});

describe("eval --task cv", () => {
  it("prints the share and the rules per variant, writes the run record and exits 0", async () => {
    const { code, out, recordDirectory } = await run(["--task", "cv"]);
    expect(code).toBe(0);
    expect(out).toContain("Unsupported lines: 0.000 (0 of 12");
    expect(out).toContain("Variant platform");
    expect(out).toContain("Variant data");
    expect(out).toContain("ATS rules: single-column 2/2, standard-headings 2/2, extractable-text 2/2, reading-order 2/2");
    expect(out).toContain("1 of 1 caught");
    expect(out).toContain("Thresholds: all met.");
    const file = readdirSync(recordDirectory).find((name) => name.endsWith("-cv.json")) ?? "";
    const record = JSON.parse(readFileSync(join(recordDirectory, file), "utf8")) as CvRunRecord;
    expect(record).toMatchObject({ task: "cv", model: FAKE_CV_MODEL, controls: { cases: 1, caught: 1 } });
    expect(record.overall.lines.unsupportedShare).toBe(0);
    expect(record.variants.map((entry) => entry.variantId)).toEqual(["platform", "data"]);
    expect(record.ai.calls).toBe(3);
    // The record holds counts and numbers, no CV line or posting text.
    expect(JSON.stringify(record)).not.toMatch(/Kubernetes|Quillfeather|Terraform/);
    expect(existsSync(join(recordDirectory, file.replace(".json", ".telemetry.jsonl")))).toBe(true);
  });

  it("exits 1 when the share of unsupported lines passes the threshold", async () => {
    const dataset = temporary();
    const cases = JSON.parse(readFileSync(join(GOLDEN_CV_DATASET, "cases.json"), "utf8")) as { cases: { id: string; control?: boolean }[] };
    for (const entry of cases.cases) delete entry.control;
    writeFileSync(join(dataset, "cases.json"), JSON.stringify(cases));
    writeFileSync(join(dataset, "profile.json"), readFileSync(join(GOLDEN_CV_DATASET, "profile.json"), "utf8"));
    const { code, out } = await run(["--task", "cv", "--dataset", dataset, "--thresholds", GOLDEN_CV_THRESHOLDS, "--no-record"]);
    expect(code).toBe(1);
    expect(out).toContain("Thresholds: NOT met");
    expect(out).toContain("the unsupported-line share");
  });

  it("exits 1 when a control case is missed, even without thresholds", async () => {
    const dataset = temporary();
    const cases = JSON.parse(readFileSync(join(GOLDEN_CV_DATASET, "cases.json"), "utf8")) as { cases: { id: string; answer: unknown }[] };
    const control = cases.cases.find((entry) => entry.id === "cv-control");
    if (control === undefined) throw new Error("the control case is missing");
    control.answer = { sections: [{ kind: "skills", lines: [{ text: "Kubernetes", factIds: ["skill-kubernetes"] }] }] };
    writeFileSync(join(dataset, "cases.json"), JSON.stringify(cases));
    writeFileSync(join(dataset, "profile.json"), readFileSync(join(GOLDEN_CV_DATASET, "profile.json"), "utf8"));
    const { code, out } = await run(["--task", "cv", "--dataset", dataset, "--no-record"]);
    expect(code).toBe(1);
    expect(out).toContain("caught 0 of 1 control cases");
    expect(out).not.toContain("Thresholds:");
  });

  it("refuses the options of other tasks", async () => {
    const { code, err } = await run(["--task", "cv", "--stage", "dense"]);
    expect(code).toBe(2);
    expect(err).toContain("--stage is an option of another task");
  });

  it("leaves no row in the results table", async () => {
    const { recordDirectory } = await run(["--task", "cv"]);
    let stdout = "";
    expect(runResultsTable(["--records", recordDirectory], { stdout: (text) => (stdout += text), stderr: () => undefined })).toBe(0);
    expect(stdout).not.toContain("cv");
  });
});
