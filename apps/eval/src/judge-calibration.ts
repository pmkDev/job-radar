import { existsSync, readFileSync } from "node:fs";
import {
  cohensKappa,
  compareByEmbedding,
  DEFAULT_SIMILARITY_THRESHOLDS,
  fakeAiProvider,
  JobRadarError,
  JUDGE_KAPPA_THRESHOLD,
  JUDGE_PROMPT_VERSION,
  judgeSupport,
  judgeVerdictsCounted,
  type AiProvider,
  type Embedder,
  type JudgeCalibrationRecord,
  type KappaResult,
} from "@job-radar/core";

export const STATEMENTS_FILE_NAME = "statements.json";
export const STATEMENTS_SCHEMA_VERSION = 1;

/** An invented statement labelled by hand: whether the quote supports the claim, and what the fake judge of the CI run answers. */
export interface LabelledStatement {
  id: string;
  claim: string;
  quote: string;
  /** The label: the quote shows that the claim holds. */
  supported: boolean;
  /** The scripted verdict of the fake judge. Used only by the fake judge; a real judge never sees it. Absent in a dataset made for a real judge. */
  fakeJudge?: boolean;
}

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid labelled statements: ${where}: ${detail}`);

/** Labelled statements from the text of a `statements.json`. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseLabelledStatementsText(text: string): LabelledStatement[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("statements", "the file is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("statements", "expected an object");
  const root = value as Record<string, unknown>;
  if (root["schemaVersion"] !== STATEMENTS_SCHEMA_VERSION) throw invalid("statements.schemaVersion", `expected ${STATEMENTS_SCHEMA_VERSION}`);
  const list = root["statements"];
  if (!Array.isArray(list) || list.length === 0) throw invalid("statements.statements", "expected a non-empty list");
  const ids = new Set<string>();
  return list.map((entry: unknown, index) => {
    const where = `statements.statements[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw invalid(where, "expected an object");
    const fields = entry as Record<string, unknown>;
    const text = (name: string): string => {
      const field = fields[name];
      if (typeof field !== "string" || field.trim() === "") throw invalid(`${where}.${name}`, "expected a non-empty string");
      return field;
    };
    const flag = (name: string): boolean | undefined => {
      const field = fields[name];
      if (field !== undefined && typeof field !== "boolean") throw invalid(`${where}.${name}`, "expected true or false");
      return field;
    };
    const id = text("id");
    if (ids.has(id)) throw invalid(`${where}.id`, `"${id}" is used twice`);
    ids.add(id);
    const supported = flag("supported");
    if (supported === undefined) throw invalid(`${where}.supported`, "expected true or false");
    const fakeJudge = flag("fakeJudge");
    return { id, claim: text("claim"), quote: text("quote"), supported, ...(fakeJudge === undefined ? {} : { fakeJudge }) };
  });
}

/** The labelled statements beside a dataset's cases (`statements.json` in its folder), or undefined when the folder has none. */
export function loadLabelledStatements(path: string): LabelledStatement[] | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return parseLabelledStatementsText(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof JobRadarError) throw error;
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the labelled statements at ${path}`, { cause: error });
  }
}

/** The name of the fake judge; a change to how it answers changes the name. */
export const FAKE_JUDGE_MODEL = "fake-judge-v1";

/** Whether every statement carries a scripted verdict, so that the fake judge can answer for the whole set. */
export const hasScriptedVerdicts = (statements: readonly LabelledStatement[]): boolean => statements.every((statement) => statement.fakeJudge !== undefined);

/** A fake judge for the runner and CI: it answers each call with the scripted `fakeJudge` verdicts of the pairs it is asked about, in order. No network, no cost. */
export function fakeJudgeProvider(statements: readonly LabelledStatement[]): AiProvider {
  if (!hasScriptedVerdicts(statements)) throw new JobRadarError("INVALID_CONFIG", "The fake judge needs a fakeJudge verdict on every labelled statement");
  const answer = { verdicts: statements.map((statement, index) => ({ id: index + 1, supported: statement.fakeJudge === true })) };
  return fakeAiProvider({ structured: [JSON.stringify(answer)] }).provider;
}

/** How the judge agreed with the labels. Counts and numbers only: no claim or quote. */
export interface JudgeCalibrationResult {
  model: string;
  promptVersion: string;
  kappa: KappaResult;
  threshold: number;
  /** Whether the kappa reaches the threshold, so that the judge's verdicts count. */
  counted: boolean;
  /** The judge's verdicts against the labels: yes-yes, judge yes and label no, judge no and label yes, no-no. */
  confusion: { bothSupported: number; judgeOnly: number; labelOnly: number; bothUnsupported: number };
  /** The record to commit for this model when `counted`; the same fields the app reads. */
  record: JudgeCalibrationRecord;
}

/**
 * Asks the judge about every labelled statement in one call and measures its agreement with the labels as Cohen's
 * kappa. The judge's verdicts count only when the kappa reaches `JUDGE_KAPPA_THRESHOLD`. Fails like `judgeSupport`.
 */
export async function calibrateJudge(provider: AiProvider, model: string, statements: readonly LabelledStatement[], date: Date): Promise<JudgeCalibrationResult> {
  const verdicts = await judgeSupport(provider, model, statements.map(({ claim, quote }) => ({ claim, quote })));
  const labels = statements.map((statement) => statement.supported);
  const kappa = cohensKappa(verdicts, labels);
  const count = (judge: boolean, label: boolean): number => verdicts.filter((verdict, index) => verdict === judge && labels[index] === label).length;
  return {
    model,
    promptVersion: JUDGE_PROMPT_VERSION,
    kappa,
    threshold: JUDGE_KAPPA_THRESHOLD,
    counted: judgeVerdictsCounted(kappa),
    confusion: { bothSupported: count(true, true), judgeOnly: count(true, false), labelOnly: count(false, true), bothUnsupported: count(false, false) },
    record: { model, promptVersion: JUDGE_PROMPT_VERSION, kappa: kappa.kind === "value" ? kappa.kappa : 0, labels: statements.length, date: date.toISOString().slice(0, 10) },
  };
}

/** How often the embedding stage's statuses agree with the labels. */
export interface EmbeddingAgreement {
  model: string;
  /** Statements the stage decided: similar (counts as supported) or unsupported. */
  decided: number;
  /** Decided statements whose status matches the label. */
  agreeing: number;
  /** Statements in the borderline band, which the stage leaves to the judge. */
  borderline: number;
  /** `agreeing` of `decided`; undefined when nothing was decided. */
  rate: number | undefined;
}

/** Runs the labelled statements through the embedding stage (one call, default thresholds) and counts how often its status agrees with the label. */
export async function embeddingAgreement(embedder: Embedder, statements: readonly LabelledStatement[]): Promise<EmbeddingAgreement> {
  const verdicts = await compareByEmbedding(embedder, statements.map(({ claim, quote }) => ({ claim, quote })), DEFAULT_SIMILARITY_THRESHOLDS);
  let decided = 0;
  let agreeing = 0;
  let borderline = 0;
  verdicts.forEach((verdict, index) => {
    if (verdict === "borderline") borderline += 1;
    else {
      decided += 1;
      if ((verdict === "similar") === statements[index]?.supported) agreeing += 1;
    }
  });
  return { model: embedder.model, decided, agreeing, borderline, rate: decided === 0 ? undefined : agreeing / decided };
}
