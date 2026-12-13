import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXPLANATION_ANSWER_SCHEMA_VERSION, EXPLANATION_PROMPT_VERSION, fakeAiProvider, JobRadarError, JUDGE_KAPPA_THRESHOLD, JUDGE_PROMPT_VERSION, type AiCallRecord, type Embedder, type Transport, type TransportRequest } from "@job-radar/core";
import { runEval } from "../src/eval.js";
import { loadExplanationDataset, parseExplanationCasesText, type ExplanationCase, type ExplanationEvalDataset } from "../src/explanation-dataset.js";
import { evaluateExplanations, FAKE_EXPLAINER_MODEL } from "../src/explanation-eval.js";
import type { ExplanationRunRecord } from "../src/explanation-record.js";
import { explanationThresholdFailures, parseExplanationThresholdsText } from "../src/explanation-thresholds.js";
import { calibrateJudge, fakeJudgeProvider, FAKE_JUDGE_MODEL, parseLabelledStatementsText } from "../src/judge-calibration.js";
import { GOLDEN_EXPLANATION_DATASET, GOLDEN_EXPLANATION_THRESHOLDS } from "../src/explanation-task.js";
import { runResultsTable } from "../src/results-table.js";

const golden = loadExplanationDataset(GOLDEN_EXPLANATION_DATASET);
const thresholds = parseExplanationThresholdsText(readFileSync(GOLDEN_EXPLANATION_THRESHOLDS, "utf8"));
const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-explanation-eval-"));

/** The golden dataset with the cases changed by `change`. */
const withCases = (change: (cases: ExplanationCase[]) => ExplanationCase[]): ExplanationEvalDataset => ({ ...golden, cases: change(structuredClone(golden.cases)) });

const verdict = (changes: object = {}) => ({
  mustHavesMet: [{ requirement: "Python", quote: "Strong Python and SQL", factId: "skill-python" }],
  mustHavesMissing: [],
  niceToHavesMet: [],
  niceToHavesMissing: [],
  impression: "A strong match.",
  score: 80,
  ...changes,
});

/** One posting of the golden dataset, with the three runs given. */
const singleCase = (runs: ExplanationCase["runs"]): ExplanationEvalDataset => withCases((cases) => [{ ...(cases.find((entry) => entry.id === "case-03") as ExplanationCase), runs }]);

describe("the explanation task on the invented explanation dataset", () => {
  it("measures the three metrics with the fake explainer and keeps the committed thresholds", async () => {
    const result = await evaluateExplanations(golden);
    expect(result).toMatchObject({ model: FAKE_EXPLAINER_MODEL, promptVersion: EXPLANATION_PROMPT_VERSION, answerSchemaVersion: EXPLANATION_ANSWER_SCHEMA_VERSION, runsPerPosting: 3, postings: 5, requests: 15 });
    expect(result.schemaValidity).toMatchObject({ valid: 14, repaired: 1, failed: 0 });
    expect(result.schemaValidity.rate).toBeCloseTo(14 / 15, 10);
    expect(result.statements).toMatchObject({ unsupported: 0, unsupportedRate: 0 });
    expect(result.statements.total).toBe(result.statements.supported + result.statements.similar + result.statements.unchecked);
    expect(result.scoreSpread).toEqual({ postings: 5, mean: 2.6, max: 5 });
    expect(explanationThresholdFailures(result, thresholds)).toEqual([]);
  });

  it("measures the agreement of the mean score with the user's ratings, over all postings and per variant", async () => {
    const { overall, variants } = (await evaluateExplanations(golden)).ratingAgreement;
    // Mean scores 78, 65, 85, 12.33, 71 against ratings 3, 2, 3, 0, 2: ranks 4/2/5/1/3 against 4.5/2.5/4.5/1/2.5, so 9 / sqrt(90).
    expect(overall).toMatchObject({ kind: "value", labels: 5 });
    expect(overall.kind === "value" ? overall.coefficient : undefined).toBeCloseTo(9 / Math.sqrt(90), 10);
    // Platform: scores 78, 65, 71 against ratings 3, 2, 2, so 0.866. Data has two labels, too few for a number.
    expect(variants.map((entry) => entry.variantId)).toEqual(["platform", "data"]);
    const platform = variants[0]?.agreement;
    expect(platform).toMatchObject({ kind: "value", labels: 3 });
    expect(platform?.kind === "value" ? platform.coefficient : undefined).toBeCloseTo(Math.sqrt(3) / 2, 10);
    expect(variants[1]?.agreement).toEqual({ kind: "too-few-labels", labels: 2, needed: 3 });
  });

  it("leaves unlabelled postings and requests that failed out of the agreement", async () => {
    const unlabelled = await evaluateExplanations(withCases((cases) => cases.map(({ rating: _rating, ...entry }) => entry)));
    expect(unlabelled.ratingAgreement.overall).toEqual({ kind: "too-few-labels", labels: 0, needed: 3 });
    const failing = await evaluateExplanations(withCases((cases) => cases.map((entry) => (entry.id === "case-04" ? { ...entry, runs: [["no"], ["no"], ["no"]].map((run) => run.concat("still no")) } : entry))));
    expect(failing.schemaValidity.failed).toBe(3);
    expect(failing.ratingAgreement.overall).toMatchObject({ kind: "value", labels: 4 });
  });

  it("says that the agreement is not defined when every posting has the same rating", async () => {
    const same = await evaluateExplanations(withCases((cases) => cases.map((entry) => ({ ...entry, rating: 2 }))));
    expect(same.ratingAgreement.overall).toEqual({ kind: "no-variation", labels: 5 });
  });

  it("reports one telemetry record per request, with the task, the prompt version and the repair", async () => {
    const calls: AiCallRecord[] = [];
    await evaluateExplanations(golden, { telemetry: { record: (call) => calls.push(call) } });
    expect(calls).toHaveLength(15);
    expect(calls.every((call) => call.task === "explanation" && call.promptVersion === EXPLANATION_PROMPT_VERSION && call.model === FAKE_EXPLAINER_MODEL)).toBe(true);
    expect(calls.filter((call) => call.retries > 0)).toHaveLength(1);
  });

  it("counts an invented quote as an unsupported statement: one of the three statements of a run is 1/3", async () => {
    const invented = verdict({
      mustHavesMet: [
        { requirement: "Python", quote: "Strong Python and SQL", factId: "skill-python" },
        { requirement: "Rust", quote: "Five years of production Rust", factId: "skill-python" },
        { requirement: "Airflow", quote: "Airflow in production", factId: "skill-airflow" },
      ],
    });
    const result = await evaluateExplanations(singleCase([[invented], [invented], [invented]]));
    expect(result.statements).toMatchObject({ total: 9, unsupported: 3, supported: 6, unsupportedRate: 1 / 3 });
    expect(explanationThresholdFailures(result, thresholds)).toEqual([expect.stringContaining("the unsupported-statement rate 0.3333 is above the threshold 0")]);
  });

  it("counts a fact that is not in the profile as unsupported", async () => {
    const result = await evaluateExplanations(singleCase([[verdict({ mustHavesMet: [{ requirement: "Python", quote: "Strong Python and SQL", factId: "skill-invented" }] })], [verdict()], [verdict()]]));
    expect(result.statements).toMatchObject({ total: 3, unsupported: 1 });
  });

  it("counts an answer that follows the schema only after the repair as repaired, and one that never does as failed with no statement and no score", async () => {
    const noScore = { ...verdict(), score: undefined };
    const result = await evaluateExplanations(singleCase([[verdict()], [noScore, verdict({ score: 70 })], [noScore, "not json at all"]]));
    expect(result.schemaValidity).toMatchObject({ valid: 1, repaired: 1, failed: 1 });
    expect(result.schemaValidity.rate).toBeCloseTo(1 / 3, 10);
    expect(result.statements.total).toBe(2);
    expect(result.scoreSpread).toEqual({ postings: 1, mean: 10, max: 10 });
    expect(explanationThresholdFailures(result, thresholds)).toEqual([expect.stringContaining("schema validity 0.3333 is below the threshold 0.9")]);
  });

  it("measures the spread of runs with different scores: 40, 90 and 65 are 50 points apart", async () => {
    const result = await evaluateExplanations(singleCase([[verdict({ score: 40 })], [verdict({ score: 90 })], [verdict({ score: 65 })]]));
    expect(result.scoreSpread).toEqual({ postings: 1, mean: 50, max: 50 });
    expect(explanationThresholdFailures(result, thresholds)).toEqual([expect.stringContaining("the score spread 50 is above the threshold 10")]);
  });

  it("fails with UNEXPECTED_RESPONSE, not as an invalid answer, when the script runs out", async () => {
    const noScore = { ...verdict(), score: undefined };
    await expect(evaluateExplanations(singleCase([[verdict()], [verdict()], [noScore]]))).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("says that a metric is undefined instead of passing it", () => {
    const failures = explanationThresholdFailures(
      { providerId: "p", fake: true, transport: "fake", model: "m", promptVersion: "p", answerSchemaVersion: 1, runsPerPosting: 3, postings: 0, requests: 0, schemaValidity: { rate: undefined, valid: 0, repaired: 0, failed: 0 }, statements: { total: 0, supported: 0, similar: 0, unchecked: 0, unsupported: 0, unsupportedRate: undefined }, scoreSpread: undefined, ratingAgreement: { overall: { kind: "too-few-labels", labels: 0, needed: 3 }, variants: [] }, judge: { state: "off", reason: "none" }, embeddingAgreement: undefined },
      thresholds,
    );
    expect(failures).toHaveLength(3);
    expect(failures.every((failure) => failure.includes("undefined"))).toBe(true);
  });
});

describe("the explanation dataset files", () => {
  it("has a case for every kind the metrics distinguish, with placeholder ids", () => {
    expect(golden.cases.map((entry) => entry.id)).toEqual(["case-01", "case-02", "case-03", "case-04", "case-05"]);
    expect(golden.cases.every((entry) => entry.runs.length === 3)).toBe(true);
    expect(golden.cases.some((entry) => entry.runs.some((run) => run.length === 2))).toBe(true);
    expect(golden.cases.map((entry) => entry.rating)).toEqual([3, 2, 3, 0, 2]);
    expect(golden.profile.profileId).toBe("explanation-profile");
  });

  it("names the field at fault for cases it cannot use", () => {
    const text = JSON.stringify({ schemaVersion: 1, cases: golden.cases });
    expect(parseExplanationCasesText(text, golden.profile)).toHaveLength(5);
    const change = (patch: (cases: unknown[]) => void): string => {
      const cases = structuredClone(golden.cases) as unknown[];
      patch(cases);
      return JSON.stringify({ schemaVersion: 1, cases });
    };
    expect(() => parseExplanationCasesText("not json", golden.profile)).toThrow(/not valid JSON/);
    expect(() => parseExplanationCasesText(JSON.stringify({ schemaVersion: 2, cases: [] }), golden.profile)).toThrow(/schemaVersion/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[0] as ExplanationCase).variantId = "other")), golden.profile)).toThrow(/cases\[0\]\.variantId/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[1] as ExplanationCase).id = "case-01")), golden.profile)).toThrow(/used twice/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[0] as ExplanationCase).runs = [[{}]])), golden.profile)).toThrow(/3 runs/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[0] as ExplanationCase).runs[0] = [])), golden.profile)).toThrow(/runs\[0\]/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[0] as ExplanationCase).posting.text = "")), golden.profile)).toThrow(/posting\.text/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[0] as { rating: unknown }).rating = 4)), golden.profile)).toThrow(/cases\[0\]\.rating/);
    expect(() => parseExplanationCasesText(change((cases) => ((cases[2] as { rating: unknown }).rating = "3")), golden.profile)).toThrow(/cases\[2\]\.rating/);
  });

  it("refuses a dataset that does not exist", () => {
    expect(() => loadExplanationDataset(join(temporary(), "missing"))).toThrow(JobRadarError);
  });

  it("validates the thresholds file", () => {
    const text = (changes: object) => JSON.stringify({ task: "explanation", schemaValidityMin: 0.9, unsupportedRateMax: 0, scoreSpreadMax: 10, ...changes });
    expect(parseExplanationThresholdsText(text({}))).toEqual({ schemaValidityMin: 0.9, unsupportedRateMax: 0, scoreSpreadMax: 10 });
    expect(() => parseExplanationThresholdsText("x")).toThrow(/not valid JSON/);
    expect(() => parseExplanationThresholdsText(text({ task: "matching" }))).toThrow(/thresholds\.task/);
    expect(() => parseExplanationThresholdsText(text({ schemaValidityMin: 1.5 }))).toThrow(/schemaValidityMin/);
    expect(() => parseExplanationThresholdsText(text({ scoreSpreadMax: "ten" }))).toThrow(/scoreSpreadMax/);
  });
});

describe("eval command: --task explanation", () => {
  async function run(args: string[]) {
    const recordDirectory = join(temporary(), "runs");
    let stdout = "";
    let stderr = "";
    const exitCode = await runEval(["--task", "explanation", ...args], { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => new Date("2026-12-12T08:30:00.000Z") });
    const files = (() => {
      try {
        return readdirSync(recordDirectory).sort();
      } catch {
        return [];
      }
    })();
    return { exitCode, stdout, stderr, recordDirectory, files };
  }

  it("prints the four metrics with the model, prompt version and schema version, and checks the committed thresholds", async () => {
    const { exitCode, stdout } = await run(["--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`task: explanation (fake provider fake-explainer, model ${FAKE_EXPLAINER_MODEL}, prompt ${EXPLANATION_PROMPT_VERSION}, answer schema version ${EXPLANATION_ANSWER_SCHEMA_VERSION})`);
    expect(stdout).toContain("Schema validity: 0.933 (14 valid, 1 repaired, 0 failed of 15 requests");
    expect(stdout).toContain("Unsupported statements: 0.000 (0 of 33;");
    expect(stdout).toContain("mean 2.6, max 5 over 5 postings");
    expect(stdout).toContain("ratings (Spearman rank correlation of score and 0-to-3 rating, from -1 to 1): 0.949 (5 labels)");
    expect(stdout).toContain("variant platform: 0.866 (3 labels)");
    expect(stdout).toContain("variant data: too few labels (2 of at least 3 needed)");
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("shows the judge's kappa and that its verdicts count, and how the embedding stage agrees with the labels", async () => {
    const { stdout } = await run(["--no-record"]);
    expect(stdout).toContain(`Judge calibration (model ${FAKE_JUDGE_MODEL}, prompt ${JUDGE_PROMPT_VERSION}): Cohen's kappa 0.750 over 16 labelled statements (observed agreement 0.875), threshold ${JUDGE_KAPPA_THRESHOLD}`);
    expect(stdout).toContain("7 both supported, 7 both unsupported, 1 supported only by the judge, 1 supported only by the label");
    expect(stdout).toContain("Judge verdicts: counted");
    expect(stdout).toContain("Embedding stage against the labels (model fake-hashing-v1): 0.500 (8 of 16 decided statements agree; 0 borderline");
  });

  it("says that the judge is off with --no-judge, and with a dataset that has no labelled statements", async () => {
    const off = await run(["--no-judge", "--no-record"]);
    expect(off.exitCode).toBe(0);
    expect(off.stdout).toContain("Judge: off (");
    expect(off.stdout).not.toContain("Judge calibration");
    const dataset = temporary();
    writeFileSync(join(dataset, "cases.json"), readFileSync(join(GOLDEN_EXPLANATION_DATASET, "cases.json"), "utf8"));
    writeFileSync(join(dataset, "profile.json"), readFileSync(join(GOLDEN_EXPLANATION_DATASET, "profile.json"), "utf8"));
    const without = await run(["--dataset", dataset, "--no-record"]);
    expect(without.stdout).toContain("Judge: off (no judge was given)");
    expect(without.stdout).not.toContain("Embedding stage against the labels");
  });

  it("refuses the judge options of another task, half a real judge and a judge that is not pinned", async () => {
    let stderr = "";
    const io = { stdout: () => undefined, stderr: (text: string) => (stderr += text) };
    expect(await runEval(["--no-judge"], io)).toBe(2);
    expect(stderr).toContain("option of the explanation task");
    expect((await run(["--judge-provider", "ollama", "--no-record"])).exitCode).toBe(2);
    expect((await run(["--judge-provider", "ollama", "--judge-model", "judge-model", "--no-judge", "--no-record"])).exitCode).toBe(2);
    expect((await run(["--judge-provider", "anthropic", "--judge-model", "claude-sonnet-latest", "--no-record"])).exitCode).toBe(2);
  });

  it("writes a run record and telemetry with the metrics and the versions, and no posting, quote or statement", async () => {
    const { files, recordDirectory } = await run([]);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-explanation.json", "2026-12-12T08-30-00-000Z-explanation.telemetry.jsonl"]);
    const text = readFileSync(join(recordDirectory, files[0] ?? ""), "utf8");
    const record = JSON.parse(text) as ExplanationRunRecord;
    expect(record).toMatchObject({
      task: "explanation",
      model: FAKE_EXPLAINER_MODEL,
      promptVersion: EXPLANATION_PROMPT_VERSION,
      versions: { answerSchema: EXPLANATION_ANSWER_SCHEMA_VERSION, profileSchema: 1, node: process.version },
      runsPerPosting: 3,
      requests: 15,
      profile: { profileId: "explanation-profile", profileVersion: 1 },
      dataset: { cases: 5 },
      schemaValidity: { valid: 14, repaired: 1, failed: 0 },
      unsupportedStatements: { total: 33, unsupported: 0, unsupportedRate: 0 },
      scoreSpread: { postings: 5, mean: 2.6, max: 5 },
      ratingAgreement: { overall: { kind: "value", labels: 5 }, variants: [{ variantId: "platform", agreement: { kind: "value", labels: 3 } }, { variantId: "data", agreement: { kind: "too-few-labels", labels: 2, needed: 3 } }] },
      ai: { calls: 15, failedCalls: 0 },
    });
    for (const entry of golden.cases) {
      expect(text).not.toContain(entry.posting.title);
      expect(text).not.toContain(entry.posting.company);
      expect(text).not.toContain(entry.posting.text.slice(0, 30));
    }
    const telemetry = readFileSync(join(recordDirectory, files[1] ?? ""), "utf8");
    expect(telemetry.trim().split("\n")).toHaveLength(15);
    expect(telemetry).not.toContain("Kubernetes");
    expect(record.schemaVersion).toBe(3);
    expect(record.judge).toMatchObject({ state: "measured", calibration: { model: FAKE_JUDGE_MODEL, promptVersion: JUDGE_PROMPT_VERSION, counted: true, kappa: { kind: "value", labels: 16, kappa: 0.75 }, record: { model: FAKE_JUDGE_MODEL, kappa: 0.75, labels: 16, date: "2026-12-12" } } });
    expect(record.embeddingAgreement).toMatchObject({ model: "fake-hashing-v1", decided: 16, agreeing: 8, borderline: 0, rate: 0.5 });
    for (const statement of golden.statements ?? []) expect(text).not.toContain(statement.quote);
    expect(record.ratingAgreement.overall.kind === "value" ? record.ratingAgreement.overall.coefficient : undefined).toBeCloseTo(0.9487, 4);
  });

  it("leaves no row in the results table", async () => {
    const { recordDirectory } = await run([]);
    let stdout = "";
    expect(runResultsTable(["--records", recordDirectory], { stdout: (text) => (stdout += text), stderr: () => undefined })).toBe(0);
    expect(stdout).not.toContain("explanation");
  });

  it("exits with 1 and names the metric when a threshold is missed", async () => {
    const dataset = temporary();
    writeFileSync(join(dataset, "cases.json"), JSON.stringify({ schemaVersion: 1, cases: golden.cases.map((entry) => (entry.id === "case-01" ? { ...entry, runs: [[{ ...(entry.runs[0]?.[0] as object), score: 10 }], ...entry.runs.slice(1)] } : entry)) }));
    writeFileSync(join(dataset, "profile.json"), readFileSync(join(GOLDEN_EXPLANATION_DATASET, "profile.json"), "utf8"));
    const missed = await run(["--dataset", dataset, "--thresholds", GOLDEN_EXPLANATION_THRESHOLDS, "--no-record"]);
    expect(missed.exitCode).toBe(1);
    expect(missed.stdout).toContain("Thresholds: NOT met");
    expect(missed.stdout).toContain("the score spread 70 is above the threshold 10");
    const unchecked = await run(["--dataset", dataset, "--no-record"]);
    expect(unchecked.exitCode).toBe(0);
    expect(unchecked.stdout).not.toContain("Thresholds:");
  });

  it("refuses the options of the matching task with exit code 2", async () => {
    for (const option of [["--stage", "dense"], ["--recall-k", "5"], ["--search"], ["--update-baseline", "x.json"]]) {
      const { exitCode, stderr } = await run([...option, "--no-record"]);
      expect(exitCode).toBe(2);
      expect(stderr).toContain("option of the matching task");
    }
  });

  it("refuses an unknown task with exit code 2", async () => {
    let stderr = "";
    expect(await runEval(["--task", "ranking"], { stdout: () => undefined, stderr: (text) => (stderr += text) })).toBe(2);
    expect(stderr).toContain("--task must be one of matching, explanation, mail-classification");
  });
});

describe("the explanation task with a real provider", () => {
  const KEY = "invented-anthropic-test-key";

  function anthropicAnswering(text: string): { transport: Transport; requests: TransportRequest[] } {
    const requests: TransportRequest[] = [];
    const body = JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1200, output_tokens: 150 } });
    const transport: Transport = async (request) => {
      requests.push(request);
      return { status: 200, text: body, headers: {}, bytes: body.length };
    };
    return { transport, requests };
  }

  async function run(args: string[], io: { env?: Record<string, string>; transport?: Transport }) {
    const recordDirectory = join(temporary(), "runs");
    let stdout = "";
    let stderr = "";
    const exitCode = await runEval(["--task", "explanation", ...args], { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => new Date("2026-12-12T08:30:00.000Z"), ...io });
    return { exitCode, stdout, stderr, recordDirectory };
  }

  it("asks the model for every posting three times, says that a model answered, checks no committed thresholds and keeps the key out of the record", async () => {
    const { transport, requests } = anthropicAnswering(JSON.stringify(verdict()));
    const { exitCode, stdout, recordDirectory } = await run(["--provider", "anthropic", "--model", "claude-sonnet-5-5"], { env: { JOB_RADAR_ANTHROPIC_API_KEY: KEY }, transport });
    expect(exitCode).toBe(0);
    expect(requests).toHaveLength(15);
    expect(requests.every((request) => request.headers["x-api-key"] === KEY)).toBe(true);
    expect(stdout).toContain("real provider anthropic, model claude-sonnet-5-5");
    expect(stdout).toContain("A real model answered.");
    expect(stdout).not.toContain("the model is fake");
    expect(stdout).not.toContain("Thresholds:");
    expect(stdout).toContain("Cost: about");
    const names = readdirSync(recordDirectory);
    const record = JSON.parse(readFileSync(join(recordDirectory, "2026-12-12T08-30-00-000Z-explanation.json"), "utf8")) as ExplanationRunRecord;
    expect(record).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", measuresModel: true, requests: 15 });
    for (const name of names) expect(readFileSync(join(recordDirectory, name), "utf8")).not.toContain(KEY);
  });

  it("stops with exit code 3 before a request would pass the cost ceiling", async () => {
    const { transport, requests } = anthropicAnswering(JSON.stringify(verdict()));
    const { exitCode, stderr } = await run(["--provider", "anthropic", "--model", "claude-sonnet-5-5", "--cost-ceiling", "0.0001", "--no-record"], { env: { JOB_RADAR_ANTHROPIC_API_KEY: KEY }, transport });
    expect(exitCode).toBe(3);
    expect(stderr).toContain("COST_LIMIT_EXCEEDED");
    expect(requests).toHaveLength(0);
  });

  it("stops before anything is sent when the key is missing or the model is not pinned, and refuses half a choice", async () => {
    const { transport, requests } = anthropicAnswering("{}");
    expect((await run(["--provider", "anthropic", "--model", "claude-sonnet-5-5", "--no-record"], { env: {}, transport })).exitCode).toBe(2);
    expect((await run(["--provider", "ollama", "--model", "qwen3", "--no-record"], { transport })).exitCode).toBe(2);
    expect((await run(["--provider", "ollama", "--no-record"], { transport })).exitCode).toBe(2);
    expect((await run(["--model", "claude-sonnet-5-5", "--no-record"], { transport })).exitCode).toBe(2);
    expect((await run(["--cost-ceiling", "1", "--no-record"], { transport })).exitCode).toBe(2);
    expect(requests).toHaveLength(0);
  });
});

describe("the judge's calibration with Cohen's kappa", () => {
  const statements = golden.statements ?? [];
  const date = new Date("2026-12-14T08:00:00.000Z");
  const answer = (verdicts: boolean[]) => JSON.stringify({ verdicts: verdicts.map((supported, index) => ({ id: index + 1, supported })) });

  it("has invented labelled statements with placeholder ids", () => {
    expect(statements).toHaveLength(16);
    expect(statements.map((statement) => statement.id).slice(0, 2)).toEqual(["statement-01", "statement-02"]);
    expect(statements.filter((statement) => statement.supported)).toHaveLength(8);
  });

  it("calibrates the scripted fake judge: 14 of 16 agree, so kappa is (0.875 - 0.5) / 0.5 = 0.75 and the verdicts count", async () => {
    const result = await calibrateJudge(fakeJudgeProvider(statements), FAKE_JUDGE_MODEL, statements, date);
    expect(result).toMatchObject({ counted: true, threshold: JUDGE_KAPPA_THRESHOLD, kappa: { kind: "value", labels: 16, kappa: 0.75 }, confusion: { bothSupported: 7, judgeOnly: 1, labelOnly: 1, bothUnsupported: 7 }, record: { model: FAKE_JUDGE_MODEL, promptVersion: JUDGE_PROMPT_VERSION, kappa: 0.75, labels: 16, date: "2026-12-14" } });
  });

  it("does not count a judge that agrees at chance level or worse, nor one whose kappa is not defined", async () => {
    const chance = statements.map((_, index) => index % 2 === 0);
    expect(await calibrateJudge(fakeAiProvider({ structured: [answer(chance)] }).provider, "judge-model", statements, date)).toMatchObject({ counted: false });
    const always = await calibrateJudge(fakeAiProvider({ structured: [answer(statements.map(() => true))] }).provider, "judge-model", statements, date);
    expect(always).toMatchObject({ counted: false, kappa: { kind: "value", kappa: 0 } });
    const onlySupported = statements.filter((statement) => statement.supported);
    const none = await calibrateJudge(fakeAiProvider({ structured: [answer(onlySupported.map(() => true))] }).provider, "judge-model", onlySupported, date);
    expect(none).toMatchObject({ counted: false, kappa: { kind: "undefined", reason: "no-variation" } });
  });

  it("validates labelled statements", () => {
    const text = (statement: object) => JSON.stringify({ schemaVersion: 1, statements: [{ id: "statement-01", claim: "A", quote: "B", supported: true, ...statement }] });
    expect(parseLabelledStatementsText(text({}))).toHaveLength(1);
    expect(() => parseLabelledStatementsText("x")).toThrow(/not valid JSON/);
    expect(() => parseLabelledStatementsText(text({ supported: "yes" }))).toThrow(/supported/);
    expect(() => parseLabelledStatementsText(text({ quote: "" }))).toThrow(/quote/);
    expect(() => parseLabelledStatementsText(JSON.stringify({ schemaVersion: 1, statements: [] }))).toThrow(/non-empty/);
  });

  describe("in the explanation runs", () => {
    // A borderline statement: the claim names no listed skill and is not in the quote, and the scripted embedder puts the two at cosine 0.83, between the thresholds.
    const borderlineVerdict = verdict({ mustHavesMet: [{ requirement: "Collaboration", quote: "Strong Python and SQL", factId: "skill-python" }] });
    const borderlineCase = singleCase([[borderlineVerdict], [borderlineVerdict], [borderlineVerdict]]);
    const embedder: Embedder = { model: "scripted-embedder", embed: async (texts) => texts.map((_, index) => (index % 2 === 0 ? [1, 0] : [0.83, Math.sqrt(1 - 0.83 ** 2)])) };
    const withStatements = borderlineCase;
    const judgeNo = JSON.stringify({ verdicts: [{ id: 1, supported: false }] });

    it("lets a calibrated judge decide borderline statements", async () => {
      const fake = fakeAiProvider({ structured: [answer(statements.map((statement) => statement.supported)), judgeNo, judgeNo, judgeNo] });
      const result = await evaluateExplanations(withStatements, { embedder, judge: { model: "judge-model", provider: () => fake.provider }, date });
      expect(result.judge).toMatchObject({ state: "measured", calibration: { counted: true, kappa: { kappa: 1 } } });
      expect(result.statements).toMatchObject({ total: 3, unsupported: 3, similar: 0 });
      expect(fake.requests).toHaveLength(4);
    });

    it("below the threshold no metric depends on a judge verdict: no call is made and borderline statements stay similar", async () => {
      const fake = fakeAiProvider({ structured: [answer(statements.map((statement) => !statement.supported)), judgeNo, judgeNo, judgeNo] });
      const result = await evaluateExplanations(withStatements, { embedder, judge: { model: "judge-model", provider: () => fake.provider }, date });
      expect(result.judge).toMatchObject({ state: "measured", calibration: { counted: false, kappa: { kappa: -1 } } });
      expect(result.statements).toMatchObject({ total: 3, unsupported: 0, similar: 3, unsupportedRate: 0 });
      // Only the calibration call was made.
      expect(fake.requests).toHaveLength(1);
    });

    it("measures no judge without a judge or without labelled statements, and makes no call then", async () => {
      expect((await evaluateExplanations(withStatements, { embedder })).judge).toEqual({ state: "off", reason: "no judge was given" });
      const fake = fakeAiProvider({ structured: [] });
      const { statements: _labels, ...withoutStatements } = borderlineCase;
      const unlabelled = await evaluateExplanations(withoutStatements, { embedder, judge: { model: "judge-model", provider: () => fake.provider } });
      expect(unlabelled.judge).toEqual({ state: "off", reason: "the dataset has no labelled statements" });
      expect(unlabelled.embeddingAgreement).toBeUndefined();
      expect(fake.requests).toHaveLength(0);
    });

    it("measures how often the embedding stage's statuses agree with the labels", async () => {
      // Every pair has cosine 0.83 here: all borderline, none decided.
      const borderline = (await evaluateExplanations(withStatements, { embedder })).embeddingAgreement;
      expect(borderline).toEqual({ model: "scripted-embedder", decided: 0, agreeing: 0, borderline: 16, rate: undefined });
      const supportedFirst: Embedder = { model: "scripted-embedder", embed: async (texts) => texts.map((_, index) => (index % 2 === 0 || index < 2 ? [1, 0] : [0, 1])) };
      // The first pair is identical (similar, labelled supported: agrees); the other 15 are orthogonal (unsupported), and 8 of them are labelled unsupported.
      expect((await evaluateExplanations(withStatements, { embedder: supportedFirst })).embeddingAgreement).toMatchObject({ decided: 16, agreeing: 1 + 8, borderline: 0, rate: 9 / 16 });
    });
  });
});
