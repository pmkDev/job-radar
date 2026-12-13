import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EXPLANATION_ANSWER_SCHEMA_VERSION, JobRadarError, PROFILE_SCHEMA_VERSION, summarizeAiCalls, unpinnedModelProblem, type AiCallRecord, type AiTelemetrySink, type Transport } from "@job-radar/core";
import { jsonlTelemetrySink, nodeTransport } from "@job-radar/core/node";
import type { SpawnClaude } from "./claude-code-provider.js";
import type { CostCeiling } from "./cost-ceiling.js";
import { evalAccess, missingCredential, type EvalProvider } from "./eval-provider.js";
import { fakeHashingEmbedder } from "./fake-embedder.js";
import { FAKE_JUDGE_MODEL, fakeJudgeProvider, hasScriptedVerdicts } from "./judge-calibration.js";
import { loadExplanationDataset } from "./explanation-dataset.js";
import { evaluateExplanations, fakeExplanationModel, type EvalJudge, type ExplanationModel } from "./explanation-eval.js";
import { buildExplanationRecord } from "./explanation-record.js";
import { formatExplanationReport } from "./explanation-report.js";
import { explanationThresholdFailures, parseExplanationThresholdsText } from "./explanation-thresholds.js";
import { runFileStem, runTelemetryFileName } from "./run-record.js";

/** The invented explanation dataset of the core's tests: the default dataset of the explanation task, measured against the committed thresholds. */
export const GOLDEN_EXPLANATION_DATASET = fileURLToPath(new URL("../../../packages/core/test/fixtures/explanation-dataset/", import.meta.url));

/** The thresholds picked from the first measurement of the explanation task with the fake explainer on the invented explanation dataset. */
export const GOLDEN_EXPLANATION_THRESHOLDS = fileURLToPath(new URL("../thresholds/explanation-golden.json", import.meta.url));

export interface ExplanationTaskOptions {
  /** A dataset folder or cases file; the invented explanation dataset when absent. */
  dataset?: string;
  profile?: string;
  /** Thresholds to check; the committed ones when absent and the dataset is the invented one. */
  thresholds?: string;
  /** Who answers; the fake explainer when absent. */
  explainer?: ExplanationModel;
  /**
   * The judge to calibrate against the dataset's labelled statements: `fake` answers with the statements' scripted verdicts
   * (no network, no cost), `off` measures none, a provider and a pinned model ask a real judge (the key comes from the
   * environment; Anthropic without a key goes through Claude Code with `CLAUDE_CODE_OAUTH_TOKEN`). By default the fake judge, when every statement has a scripted verdict, and otherwise none.
   */
  judge?: "fake" | "off" | { provider: EvalProvider; model: string };
  /** Where a real judge reads its credential from (an API key, or for Anthropic the Claude Code OAuth token); defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network of a real judge. */
  transport?: Transport;
  /** The hard cost ceiling of the run; a real judge's requests count against it too. */
  ceiling?: CostCeiling;
  /** Replaces the Claude Code CLI of a real judge (tests). */
  spawnClaude?: SpawnClaude | undefined;
  writeRecord: boolean;
  recordDirectory: string;
  date: Date;
  evalApp: string;
}

/** The judge of a run: see `ExplanationTaskOptions.judge`. Throws `INVALID_OPTION` for a real judge without a pinned model, `UNAUTHORIZED` for a missing credential, `INVALID_CONFIG` for a fake judge without scripted verdicts. */
function chooseJudge(options: ExplanationTaskOptions, statements: Parameters<typeof hasScriptedVerdicts>[0] | undefined): EvalJudge | undefined {
  const wanted = options.judge ?? (statements !== undefined && hasScriptedVerdicts(statements) ? "fake" : "off");
  if (wanted === "off") return undefined;
  if (statements === undefined) throw new JobRadarError("INVALID_CONFIG", "A judge needs labelled statements: put a statements.json beside the cases");
  if (wanted === "fake") return { model: FAKE_JUDGE_MODEL, provider: () => fakeJudgeProvider(statements), transport: "fake" };
  // The registry's check knows no OpenAI; its only provider-specific rule is the tag of an Ollama id.
  const problem = unpinnedModelProblem(wanted.provider === "openai" ? "anthropic" : wanted.provider, wanted.model);
  if (problem !== undefined) throw new JobRadarError("INVALID_OPTION", `--judge-model: ${problem}`);
  // The API key wins; Anthropic without one goes through Claude Code headless with the OAuth token, like the explainer.
  const access = evalAccess(wanted.provider, options.env ?? process.env, options.transport ?? nodeTransport(), 4096, options.spawnClaude);
  if (access === undefined) throw new JobRadarError("UNAUTHORIZED", `${missingCredential(wanted.provider)}: a real judge needs a credential of the provider in the environment`);
  const adapter = options.ceiling === undefined ? access.adapter : options.ceiling.guard(access.adapter, { local: wanted.provider === "ollama" });
  return { model: wanted.model, provider: () => adapter, transport: access.transport };
}

/** Runs the explanation task, prints its report, writes the run record, and returns the exit code (1 when a threshold is missed). */
export async function runExplanationTask(options: ExplanationTaskOptions, stdout: (text: string) => void): Promise<number> {
  const explainer = options.explainer ?? fakeExplanationModel();
  const useGolden = options.dataset === undefined;
  const loaded = loadExplanationDataset(options.dataset ?? GOLDEN_EXPLANATION_DATASET, options.profile);
  const calls: AiCallRecord[] = [];
  const recordDirectory = resolve(options.recordDirectory);
  const stem = runFileStem({ date: options.date.toISOString(), stage: "explanation", search: false });
  const telemetryFile = options.writeRecord ? join(recordDirectory, runTelemetryFileName({ date: options.date.toISOString(), stage: "explanation", search: false })) : undefined;
  if (telemetryFile !== undefined) {
    mkdirSync(recordDirectory, { recursive: true });
    rmSync(telemetryFile, { force: true });
  }
  const fileSink = telemetryFile === undefined ? undefined : jsonlTelemetrySink(telemetryFile);
  const telemetry: AiTelemetrySink = {
    record(call) {
      calls.push(call);
      fileSink?.record(call);
    },
  };
  const judge = chooseJudge(options, loaded.statements);
  const result = await evaluateExplanations(loaded, { telemetry, explainer, date: options.date, ...(judge === undefined ? {} : { judge }), ...(loaded.statements === undefined ? {} : { statementEmbedder: fakeHashingEmbedder() }) });

  const thresholdFile = options.thresholds ?? (useGolden && explainer.fake ? GOLDEN_EXPLANATION_THRESHOLDS : undefined);
  let problems: string[] | undefined;
  if (thresholdFile !== undefined) {
    let text: string;
    try {
      text = readFileSync(resolve(thresholdFile), "utf8");
    } catch (error) {
      throw new JobRadarError("INVALID_CONFIG", `Cannot read the thresholds at ${thresholdFile}`, { cause: error });
    }
    problems = explanationThresholdFailures(result, parseExplanationThresholdsText(text));
  }
  stdout(formatExplanationReport(result, problems));

  if (options.writeRecord) {
    const record = buildExplanationRecord({
      result,
      date: options.date,
      versions: { evalApp: options.evalApp, node: process.version, profileSchema: PROFILE_SCHEMA_VERSION, answerSchema: EXPLANATION_ANSWER_SCHEMA_VERSION },
      profile: { profileId: loaded.profile.profileId, profileVersion: loaded.profile.profileVersion },
      dataset: { cases: loaded.cases.length, sha256: loaded.sha256 },
      ai: summarizeAiCalls(calls),
    });
    const file = join(recordDirectory, `${stem}.json`);
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`Run record: ${file}\n`);
    if (calls.length > 0) stdout(`Telemetry: ${telemetryFile}\n`);
  }
  return problems !== undefined && problems.length > 0 ? 1 : 0;
}
