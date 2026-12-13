import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DEFAULT_NO_ANSWER_DAYS, exportOutcomes, isDay, JobRadarError, LABEL_SCHEMA_VERSION, PROFILE_SCHEMA_VERSION, QUERY_BUILDERS, serializeOutcomeDataset, summarizeAiCalls, today, type AiCallRecord, type AiTelemetrySink, type QueryBuilderName, type Transport } from "@job-radar/core";
import { jsonlTelemetrySink } from "@job-radar/core/node";
import { buildBaseline } from "./baseline.js";
import { COMPARISON_STAGES, runCompareModels } from "./compare-models-task.js";
import type { FetchJson } from "./model-revision.js";
import type { CreateExtractor } from "./node-embedder.js";
import type { SpawnClaude } from "./claude-code-provider.js";
import { loadApplications, loadDataset, loadOutcomes, localDatasetPath, OUTCOMES_FILE_NAME } from "./dataset-files.js";
import { DEFAULT_KS, EVAL_STAGES, evaluateDataset, isDenseStage, isFusedStage, isRerankedStage, type EvalKs, type EvalStage } from "./evaluate.js";
import { evaluateOutcomes } from "./outcomes.js";
import { formatOutcomeReport } from "./outcomes-report.js";
import { GOLDEN_CV_DATASET, GOLDEN_CV_THRESHOLDS, runCvTask } from "./cv-task.js";
import { GOLDEN_EXPLANATION_DATASET, GOLDEN_EXPLANATION_THRESHOLDS, runExplanationTask } from "./explanation-task.js";
import { chooseRealModels, DEFAULT_COST_CEILING_USD, MODEL_VARIABLES } from "./real-models.js";
import { costCeiling } from "./cost-ceiling.js";
import { realExplanationModel } from "./explanation-provider.js";
import { fakeMailClassifier } from "./mail-eval.js";
import { MAIL_EVAL_PROVIDERS, realMailClassifier } from "./mail-provider.js";
import { GOLDEN_MAIL_DATASET, GOLDEN_MAIL_THRESHOLDS, runMailTask } from "./mail-task.js";
import { formatReport, formatSearchReport } from "./report.js";
import { searchAndMeasure } from "./search.js";
import { buildRunRecord, runRecordFileName, runTelemetryFileName } from "./run-record.js";
import { parseThresholdsText, thresholdFailures, thresholdsApply, type Thresholds } from "./thresholds.js";

/** The repository root, whether this file runs from `src` or from the build in `dist`. */
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The invented golden dataset of the core's tests: the default dataset, measured against the committed thresholds. */
export const GOLDEN_DATASET = join(REPOSITORY_ROOT, "packages", "core", "test", "fixtures", "golden-dataset");

/** The thresholds picked from the first BM25 measurement on the golden dataset. */
export const GOLDEN_THRESHOLDS = fileURLToPath(new URL("../thresholds/bm25-golden.json", import.meta.url));

/** The thresholds picked from the first measurement of the dense stage with the fake hashing model on the golden dataset. */
export const GOLDEN_DENSE_THRESHOLDS = fileURLToPath(new URL("../thresholds/dense-golden.json", import.meta.url));

/** The thresholds picked from the first measurement of the fused stage (BM25 and fake-model dense, Reciprocal Rank Fusion) on the golden dataset. */
export const GOLDEN_FUSED_THRESHOLDS = fileURLToPath(new URL("../thresholds/fused-golden.json", import.meta.url));

/** The thresholds picked from the first measurement of the reranked stage (the fused ranking reranked by the fake reranker) on the golden dataset. */
export const GOLDEN_RERANKED_THRESHOLDS = fileURLToPath(new URL("../thresholds/reranked-golden.json", import.meta.url));

export { GOLDEN_CV_DATASET, GOLDEN_CV_THRESHOLDS, GOLDEN_EXPLANATION_DATASET, GOLDEN_EXPLANATION_THRESHOLDS, GOLDEN_MAIL_DATASET, GOLDEN_MAIL_THRESHOLDS };

/** The tasks the runner measures: the matching stages (the default), the explanation of a posting's fit, the classification of a mail and the quality of a generated CV. */
export const EVAL_TASKS = ["matching", "explanation", "mail-classification", "cv"] as const;

/** Where run records go: inside `.job-radar/`, which git ignores. */
export const DEFAULT_RECORD_DIRECTORY = join(".job-radar", "eval-runs");

export interface EvalIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Replaces the folder the run record is written to. */
  recordDirectory?: string;
  /** Replaces the repository root that `--local` resolves in. */
  root?: string;
  now?: () => Date;
  /** Replaces the real embedding models of `--compare-models` (tests): the loading of the model and the lookup of its commit. */
  models?: { createExtractor?: CreateExtractor; fetchJson?: FetchJson };
  /** Where a real mail run reads its key from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the network of a real mail run. */
  transport?: Transport;
  /** Replaces the Claude Code CLI of a run that reaches Claude with an OAuth token. */
  spawnClaude?: SpawnClaude;
}

const USAGE = `usage: eval [--task ${EVAL_TASKS.join("|")}] [--dataset <folder or file> | --local <name>] [--profile <file>] [--stage ${EVAL_STAGES.join("|")}]
            [--recall-k <n>] [--precision-k <n>] [--ndcg-k <n>] [--query-builder ${QUERY_BUILDERS.join("|")}]
            [--fusion-constant <n>] [--thresholds <file>] [--search] [--no-record] [--update-baseline <file>]
            [--provider ${MAIL_EVAL_PROVIDERS.join("|")} --model <pinned model id>] [--cost-ceiling <usd>]
            [--judge-provider ${MAIL_EVAL_PROVIDERS.join("|")} --judge-model <pinned model id> | --no-judge]
       eval --compare-models [--dataset <folder or file> | --local <name>] [--profile <file>] [--stage ${COMPARISON_STAGES.join("|")}] [--recall-k <n>] [--precision-k <n>] [--ndcg-k <n>]
            [--fake-models] [--revision <model id>=<commit>]... [--no-record]
       eval --export-outcomes <applications file or backup> --local-outcomes <name> [--today <YYYY-MM-DD>] [--no-answer-days <n>]
       eval (--outcomes <folder or file> | --local-outcomes <name>) [--profile <file>]
  --compare-models compares the candidate browser embedding models (a multilingual E5 and EmbeddingGemma, listed in the core) on a dataset: each model runs the parameter search of the stage on the training part of the fixed split
  and is measured once on the test part; the models are printed side by side with model, commit and date, and a run record per model and one for the comparison are written. The real models download their weights from the model host
  the first time (kept in .job-radar/models) and need a machine that reaches it: run it by hand, never in CI. The E5 model runs at the app's pinned commit, the other at the host's latest commit unless --revision <model id>=<commit> names one.
  --fake-models runs two fake hashing models instead (no weights, no network), which is what CI does. Without --dataset and --local it uses the invented golden dataset. It takes no thresholds, query builder, fusion constant, --search or --update-baseline.
  --task explanation asks the explanation task for every posting of an explanation dataset (a folder with cases.json and profile.json) three times with a fake explainer that gives scripted answers (no network, no cost),
  and prints the schema validity, the share of unsupported statements and the score spread over the three runs, with the model, prompt version and answer schema version. Without --dataset and --local it measures the
  invented explanation dataset against the committed thresholds (thresholds/explanation-golden.json); --thresholds names another file. It takes no stage, K, query builder, fusion constant, --search or --update-baseline.
  With --provider and --model a real model explains every posting three times instead (the key is read from JOB_RADAR_<PROVIDER>_API_KEY; Ollama needs none), counted against --cost-ceiling <usd> (default ${DEFAULT_COST_CEILING_USD}); the committed thresholds are then not checked.
  The report also shows the judge's agreement with the hand-labelled statements of the dataset (statements.json beside cases.json) as Cohen's kappa and whether its verdicts count (kappa at or above the threshold of the core;
  below it no metric depends on a judge verdict), and how often the embedding stage's statuses agree with the labels. By default a fake judge with scripted verdicts is calibrated (no network, no cost); --judge-provider and --judge-model
  (a pinned model id; key from JOB_RADAR_<PROVIDER>_API_KEY, or for anthropic without a key CLAUDE_CODE_OAUTH_TOKEN through Claude Code) calibrate a real judge, counted against the same --cost-ceiling, and the run record's judge.calibration.record is the entry to commit for it; --no-judge measures none and the report says so.
  --task cv generates a CV for every invented posting of a CV dataset (a folder with cases.json and profile.json) with a fake CV model that gives scripted answers (no network, no cost), checks every line with the evidence check
  and the layout with the ATS rules, and prints per variant and overall the share of unsupported lines (the target is 0), the result of each ATS rule and the keyword coverage of the posting's must-have terms. A control case with a
  deliberately unsupported line must be caught by the check; it is reported apart and not counted in the share. Without --dataset and --local it measures the invented CV dataset against the committed thresholds
  (thresholds/cv-golden.json); --thresholds names another file. It takes no stage, K, query builder, fusion constant, --search, --update-baseline, --provider or --model.
  --task mail-classification classifies every invented mail of a mail dataset (a folder with mails.json) through the app's own classifyMail, checks that redaction leaves no address or number in what would be sent, matches the
  answer to the dataset's applications and prints the class accuracy with a confusion table, the company and role accuracy and the match accuracy. Without --provider the classifier is fake (scripted answers, no network, no cost):
  the numbers then guard the checks and measure no model. With --provider and --model a real model answers (the key is read from JOB_RADAR_<PROVIDER>_API_KEY; Ollama needs none); only redacted text is sent, and the run
  record says that it measures a model. Without --dataset and --local it uses the invented mail dataset; the committed thresholds (thresholds/mail-golden.json) are checked for the fake classifier on it only, --thresholds names another file.
  A real run counts its requests against --cost-ceiling <usd> (default ${DEFAULT_COST_CEILING_USD}) and stops with exit code 3 before a request would pass it. It takes no stage, K, query builder, fusion constant, --search, --update-baseline or --profile.
  Ranks the rated postings of every variant with the stage and prints Recall@K, Precision@K, nDCG@K and MRR.
  The fused stages rank with the Reciprocal Rank Fusion of BM25 and dense and print BM25, dense and fused metrics side by side.
  The reranked stages rerank the fused top 100 with a fake reranker (it scores each posting from its rating; no network, no cost) and add the reranked metrics to that table.
  The dense and fused stages embed with a fake hashing model (no network, no cost) unless the environment chooses a real one.
  Real models (matching task): ${MODEL_VARIABLES.rerankProvider} (anthropic, gemini or ollama) and ${MODEL_VARIABLES.rerankModel} choose the reranker, ${MODEL_VARIABLES.embeddingProvider} (browser, gemini or ollama)
  and ${MODEL_VARIABLES.embeddingModel} the embeddings; the key is read from JOB_RADAR_<PROVIDER>_API_KEY (Ollama and the browser model need none) and is never written anywhere. Anthropic without
  a key but with CLAUDE_CODE_OAUTH_TOKEN (a subscription token) runs through Claude Code headless (claude -p), here and for --provider anthropic; the report and the record then say
  transport claude-code, whose numbers are not comparable 1:1 with an API run (no temperature setting, Claude Code's own context, subscription quota instead of USD). A stage without a choice or without its
  key runs the fake model, and the report and the record say which stages are real. --cost-ceiling <usd> (default ${DEFAULT_COST_CEILING_USD}) is a hard limit: a request whose estimate would pass it is not sent, and the run stops without a report (exit code 3).
  A real run takes no --search and no --update-baseline, and the committed thresholds are not checked for it.
  --search splits the ratings by a fixed rule, picks the stage's parameters (BM25 k1 and b, or the dense chunk size, overlap and best chunks, and the query builder) on the training part only, and prints the chosen
  parameters with the training and the test metrics apart; it takes no --query-builder, no --fusion-constant and no --thresholds.
  For the fused stages --search picks the fusion constant (1, 10, 30, 60, 100) and the query builder.
  Without --dataset and --local it measures the invented golden dataset against the committed thresholds.
  --local reads datasets/local/<name> (the ignored folder for real datasets; an empty name, --local "", reads datasets/local itself).
  A dataset folder holds labels.json and profile.json; for a single file the profile is --profile or profile.json beside it.
  --update-baseline writes the metrics of this run (aggregate numbers, models, date; no dataset content) as the new baseline file; commit it in a pull request. Only for the invented golden dataset: it takes no --local and no --search.
  A run record (no dataset content) is written to .job-radar/eval-runs/ unless --no-record is given, with the run's AI calls, tokens and estimated cost; each AI call (the fake reranker's) is also one line of a .telemetry.jsonl file beside it.
  --export-outcomes reads the applications (the application store's file or an export of all data) and writes datasets/local/<name>/outcomes.json: per finished application only the role variant, the outcome (offer, invited, rejected, no answer) and the frozen posting, no notes, dates or mails. Pending applications and applications without a variant are left out. Copy the profile.json of the variants beside it.
  --outcomes or --local-outcomes (datasets/local/<name>, the ignored folder) reads such a file and reports where BM25, dense and fused placed the postings of each outcome class, with the sample size. It takes no dataset, stage or search option and writes no run record.
  Exit code: 0 success, 1 a threshold is not met, 2 wrong usage or invalid input, 3 the cost ceiling stopped a run with real models.
`;

function positiveInteger(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value)) throw new JobRadarError("INVALID_OPTION", `--${name} must be a whole number of 1 or more, not "${value}"`);
  return Number(value);
}

function nonNegativeNumber(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const number = value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(number) || number < 0) throw new JobRadarError("INVALID_OPTION", `--${name} must be a number of 0 or more, not "${value}"`);
  return number;
}

/** The cost ceiling of a run in USD from `--cost-ceiling`, or the default. */
function costCeilingOf(value: string | undefined): number {
  return nonNegativeNumber("cost-ceiling", value) ?? DEFAULT_COST_CEILING_USD;
}

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new JobRadarError("INVALID_OPTION", `--${name} must be one of ${allowed.join(", ")}, not "${value}"`);
  return found;
}

async function run(args: readonly string[], io: EvalIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      task: { type: "string" },
      dataset: { type: "string" },
      local: { type: "string" },
      profile: { type: "string" },
      stage: { type: "string" },
      "recall-k": { type: "string" },
      "precision-k": { type: "string" },
      "ndcg-k": { type: "string" },
      "query-builder": { type: "string" },
      "fusion-constant": { type: "string" },
      thresholds: { type: "string" },
      search: { type: "boolean" },
      "no-record": { type: "boolean" },
      "update-baseline": { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      "cost-ceiling": { type: "string" },
      "judge-provider": { type: "string" },
      "judge-model": { type: "string" },
      "no-judge": { type: "boolean" },
      outcomes: { type: "string" },
      "local-outcomes": { type: "string" },
      "export-outcomes": { type: "string" },
      today: { type: "string" },
      "no-answer-days": { type: "string" },
      "compare-models": { type: "boolean" },
      "fake-models": { type: "boolean" },
      revision: { type: "string", multiple: true },
    },
    allowPositionals: false,
  });
  if (values["compare-models"] !== true && (values["fake-models"] !== undefined || values.revision !== undefined)) throw new JobRadarError("INVALID_OPTION", "--fake-models and --revision belong to --compare-models");
  if (values.outcomes !== undefined || values["local-outcomes"] !== undefined || values["export-outcomes"] !== undefined) return runOutcomes(values, io);
  if (values.today !== undefined || values["no-answer-days"] !== undefined) throw new JobRadarError("INVALID_OPTION", "--today and --no-answer-days belong to --export-outcomes");
  if (values.dataset !== undefined && values.local !== undefined) throw new JobRadarError("INVALID_OPTION", "Give --dataset or --local, not both");
  if (values["compare-models"] === true) return runComparison(values, io);
  if (values["fake-models"] !== undefined || values.revision !== undefined) throw new JobRadarError("INVALID_OPTION", "--fake-models and --revision belong to --compare-models");
  const task = oneOf("task", values.task, EVAL_TASKS, "matching");
  if (task !== "explanation") {
    const judgeOnly = (["judge-provider", "judge-model", "no-judge"] as const).find((name) => values[name] !== undefined);
    if (judgeOnly !== undefined) throw new JobRadarError("INVALID_OPTION", `--${judgeOnly} is an option of the explanation task; drop it`);
  }
  if (task === "explanation") return runExplanation(values, io);
  if (task === "mail-classification") return runMail(values, io);
  if (task === "cv") return runCv(values, io);
  for (const name of REAL_RUN_OPTIONS) if (values[name] !== undefined) throw new JobRadarError("INVALID_OPTION", `--${name} is an option of the mail-classification task and the explanation task; drop it`);
  const costLimitUsd = costCeilingOf(values["cost-ceiling"]);
  const stage: EvalStage = oneOf("stage", values.stage, EVAL_STAGES, "bm25");
  const queryBuilder: QueryBuilderName = oneOf("query-builder", values["query-builder"], QUERY_BUILDERS, "goals-and-facts");
  const ks: EvalKs = {
    recall: positiveInteger("recall-k", values["recall-k"], DEFAULT_KS.recall),
    precision: positiveInteger("precision-k", values["precision-k"], DEFAULT_KS.precision),
    ndcg: positiveInteger("ndcg-k", values["ndcg-k"], DEFAULT_KS.ndcg),
  };
  const fusionConstant = nonNegativeNumber("fusion-constant", values["fusion-constant"]);
  const search = values.search === true;
  if (search && fusionConstant !== undefined) throw new JobRadarError("INVALID_OPTION", "--search picks the fusion constant itself; drop --fusion-constant");
  if (search && values["query-builder"] !== undefined) throw new JobRadarError("INVALID_OPTION", "--search picks the query builder itself; drop --query-builder");
  if (search && values.thresholds !== undefined) throw new JobRadarError("INVALID_OPTION", "--search measures no thresholds; drop --thresholds");
  const baselineFile = values["update-baseline"];
  if (baselineFile !== undefined && baselineFile === "") throw new JobRadarError("INVALID_OPTION", "--update-baseline needs a file");
  if (baselineFile !== undefined && search) throw new JobRadarError("INVALID_OPTION", "--update-baseline keeps a plain measurement; drop --search");
  if (baselineFile !== undefined && values.local !== undefined) throw new JobRadarError("INVALID_OPTION", "--update-baseline is for the invented golden dataset only; drop --local");
  const useGolden = values.dataset === undefined && values.local === undefined;
  const path = values.dataset ?? (values.local === undefined ? GOLDEN_DATASET : localDatasetPath(io.root ?? REPOSITORY_ROOT, values.local === "" ? undefined : values.local));
  const loaded = loadDataset(path, values.profile);
  const date = (io.now ?? (() => new Date()))();
  const writeRecord = values["no-record"] !== true;
  // Every AI call of the run is collected for the totals of the record; with a record, the same calls go to a JSONL file beside it, the way the app writes its telemetry.
  const calls: AiCallRecord[] = [];
  const recordDirectory = resolve(io.recordDirectory ?? DEFAULT_RECORD_DIRECTORY);
  const telemetryFile = writeRecord ? join(recordDirectory, runTelemetryFileName({ date: date.toISOString(), stage, search })) : undefined;
  if (telemetryFile !== undefined) rmSync(telemetryFile, { force: true });
  const fileSink = telemetryFile === undefined ? undefined : jsonlTelemetrySink(telemetryFile);
  const telemetry: AiTelemetrySink = {
    record(call) {
      calls.push(call);
      fileSink?.record(call);
    },
  };
  // Models from the environment: a stage without a choice or its key keeps the fake model, and the report says so.
  const models = chooseRealModels({ costLimitUsd, telemetry, ...(io.env === undefined ? {} : { env: io.env }), ...(io.transport === undefined ? {} : { transport: io.transport }), spawnClaude: io.spawnClaude, ...(io.models?.createExtractor === undefined ? {} : { createExtractor: io.models.createExtractor }) });
  const real = ((isDenseStage(stage) || isFusedStage(stage)) && models.embedder !== undefined) || (isRerankedStage(stage) && models.reranker !== undefined);
  if (real && search) throw new JobRadarError("INVALID_OPTION", "--search runs the stage many times and would multiply the cost of real models; run it with fake models, or drop --search");
  if (real && baselineFile !== undefined) throw new JobRadarError("INVALID_OPTION", "--update-baseline keeps a measurement with fake models only; unset the real model variables for it");
  const searchRun = search ? await searchAndMeasure(loaded.dataset, loaded.profile, { stage, ks, telemetry }) : undefined;
  const result =
    searchRun?.test ??
    (await evaluateDataset(loaded.dataset, loaded.profile, {
      stage,
      ks,
      queryBuilder,
      telemetry,
      ...(fusionConstant === undefined ? {} : { fusion: { constant: fusionConstant } }),
      ...(models.embedder === undefined ? {} : { embedder: models.embedder, embedderKind: "real" as const, embedderProvider: models.embedder.providerId }),
      ...(models.reranker === undefined ? {} : { reranker: models.reranker }),
      abortCheck: () => models.ceiling.assertWithin(),
    }));
  const usesReal = result.models.some((entry) => entry.kind === "real");

  // Thresholds the user names must apply; the committed ones are checked only when the run is the one they were picked for (a fusion constant of the user's is not).
  const goldenThresholds = stage === "dense" ? GOLDEN_DENSE_THRESHOLDS : stage === "fused" ? GOLDEN_FUSED_THRESHOLDS : stage === "reranked" ? GOLDEN_RERANKED_THRESHOLDS : GOLDEN_THRESHOLDS;
  const thresholdFile = values.thresholds ?? (useGolden && !search && fusionConstant === undefined && !usesReal ? goldenThresholds : undefined);
  let thresholds: Thresholds | undefined;
  if (thresholdFile !== undefined) {
    try {
      thresholds = parseThresholdsText(readFileSync(resolve(thresholdFile), "utf8"));
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("INVALID_CONFIG", `Cannot read the thresholds at ${thresholdFile}`, { cause: error });
    }
  }
  const applies = thresholds !== undefined && thresholdsApply(thresholds, result);
  if (thresholds !== undefined && !applies && values.thresholds !== undefined) {
    throw new JobRadarError("INVALID_CONFIG", `The thresholds are for stage ${thresholds.stage} with K ${thresholds.ks.recall}/${thresholds.ks.precision}/${thresholds.ks.ndcg}, not for this run`);
  }
  const problems = thresholds === undefined ? undefined : applies ? thresholdFailures(result, thresholds) : "not applicable";
  io.stdout(searchRun === undefined ? formatReport(result, problems, models.notes) : formatSearchReport(searchRun));
  if (usesReal) io.stdout(`Cost: about ${models.ceiling.spentUsd.toFixed(4)} USD of the ceiling of ${models.ceiling.limitUsd.toFixed(2)} USD (the cost Claude Code reports where it ran, else reported tokens at the price table of the core; a provider that reports none is counted at its estimate).\n`);

  if (writeRecord || baselineFile !== undefined) {
    const record = buildRunRecord({
      result,
      date,
      versions: { evalApp: appVersion(), node: process.version, labelSchema: LABEL_SCHEMA_VERSION, profileSchema: PROFILE_SCHEMA_VERSION },
      profile: loaded.profile,
      dataset: {
        labels: loaded.dataset.labels.length,
        postings: new Set(loaded.dataset.labels.map((label) => label.snapshot.id)).size,
        sha256: loaded.sha256,
      },
      search: searchRun,
      ai: summarizeAiCalls(calls),
      ...(usesReal ? { costCeilingUsd: models.ceiling.limitUsd } : {}),
    });
    if (writeRecord) {
      mkdirSync(recordDirectory, { recursive: true });
      const file = join(recordDirectory, runRecordFileName(record));
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
      io.stdout(`Run record: ${file}\n`);
      if (telemetryFile !== undefined && calls.length > 0) io.stdout(`Telemetry: ${telemetryFile}\n`);
    }
    if (baselineFile !== undefined) {
      const file = resolve(baselineFile);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(buildBaseline(record), null, 2)}\n`);
      io.stdout(`Baseline: ${file}\n`);
    }
  }
  return Array.isArray(problems) && problems.length > 0 ? 1 : 0;
}

/** The options of a run that exports or reports outcomes; the dataset options of the other runs do not apply to it. */
interface OutcomeOptions {
  outcomes?: string | undefined;
  "local-outcomes"?: string | undefined;
  "export-outcomes"?: string | undefined;
  profile?: string | undefined;
  today?: string | undefined;
  "no-answer-days"?: string | undefined;
  [other: string]: string | boolean | string[] | undefined;
}

/** The options a run of outcomes understands; any other option the user gave is refused. */
const OUTCOME_OPTIONS = ["outcomes", "local-outcomes", "export-outcomes", "profile", "today", "no-answer-days"];

/** Exports the outcomes of the applications to the ignored local folder, or reports how the stages' scores relate to the outcomes in a file there. */
async function runOutcomes(values: OutcomeOptions, io: EvalIo): Promise<number> {
  const foreign = Object.keys(values).filter((name) => !OUTCOME_OPTIONS.includes(name));
  if (foreign.length > 0) throw new JobRadarError("INVALID_OPTION", `--outcomes, --local-outcomes and --export-outcomes take no ${foreign.map((name) => `--${name}`).join(", ")}`);
  const exportFrom = values["export-outcomes"];
  const localName = values["local-outcomes"];
  if (values.outcomes !== undefined && localName !== undefined) throw new JobRadarError("INVALID_OPTION", "Give --outcomes or --local-outcomes, not both");
  if (exportFrom !== undefined) {
    if (values.outcomes !== undefined) throw new JobRadarError("INVALID_OPTION", "--export-outcomes writes to datasets/local/<name> only; use --local-outcomes <name>, not --outcomes");
    if (localName === undefined) throw new JobRadarError("INVALID_OPTION", "--export-outcomes needs --local-outcomes <name>: the export goes to datasets/local/<name>, the ignored folder for real data");
    if (values.profile !== undefined) throw new JobRadarError("INVALID_OPTION", "--export-outcomes takes no --profile; copy the profile.json beside the exported file");
    const day = values.today ?? today((io.now ?? (() => new Date()))().getTime());
    if (!isDay(day)) throw new JobRadarError("INVALID_OPTION", `--today must be a day as YYYY-MM-DD, not "${day}"`);
    const period = positiveInteger("no-answer-days", values["no-answer-days"], DEFAULT_NO_ANSWER_DAYS);
    const folder = localDatasetPath(io.root ?? REPOSITORY_ROOT, localName);
    const { dataset, excluded } = exportOutcomes(loadApplications(exportFrom), day, period);
    const file = join(folder, OUTCOMES_FILE_NAME);
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, serializeOutcomeDataset(dataset));
    io.stdout(`${dataset.outcomes.length} applications exported on ${day} (no answer after ${period} days) to ${file}\n`);
    io.stdout(`Left out: ${excluded.pending} pending, ${excluded.withoutVariant} without a role variant, ${excluded.duplicate} duplicate\n`);
    io.stdout("The file holds the role variant, the outcome and the frozen posting of each application, no notes, dates or mails. It stays in the ignored folder: never commit it. Copy the profile.json of the variants beside it to run the report.\n");
    return 0;
  }
  if (values.today !== undefined || values["no-answer-days"] !== undefined) throw new JobRadarError("INVALID_OPTION", "--today and --no-answer-days belong to --export-outcomes; the outcomes in the file are settled already");
  const path = values.outcomes ?? localDatasetPath(io.root ?? REPOSITORY_ROOT, localName === "" ? undefined : localName);
  const loaded = loadOutcomes(path, values.profile);
  io.stdout(formatOutcomeReport(await evaluateOutcomes(loaded.dataset, loaded.profile)));
  return 0;
}

/** The options a comparison of the embedding models refuses: they are about one stage's ranking, which the comparison searches for itself. */
const COMPARISON_REFUSED_OPTIONS = ["task", "cost-ceiling", "query-builder", "fusion-constant", "thresholds", "search", "update-baseline"] as const;

/** Compares the candidate browser embedding models on a dataset (see `runCompareModels`). */
async function runComparison(values: Record<string, string | boolean | string[] | undefined>, io: EvalIo): Promise<number> {
  const foreign = COMPARISON_REFUSED_OPTIONS.find((name) => values[name] !== undefined);
  if (foreign !== undefined) throw new JobRadarError("INVALID_OPTION", `--${foreign} is not an option of --compare-models${foreign === "search" ? ", which always searches the parameters on the training part" : ""}`);
  const single = (name: string): string | undefined => {
    const value = values[name];
    return typeof value === "string" ? value : undefined;
  };
  const stage = oneOf("stage", single("stage"), COMPARISON_STAGES, "dense");
  const ks: EvalKs = {
    recall: positiveInteger("recall-k", single("recall-k"), DEFAULT_KS.recall),
    precision: positiveInteger("precision-k", single("precision-k"), DEFAULT_KS.precision),
    ndcg: positiveInteger("ndcg-k", single("ndcg-k"), DEFAULT_KS.ndcg),
  };
  const revisions: Record<string, string> = {};
  for (const entry of Array.isArray(values["revision"]) ? values["revision"] : []) {
    const at = entry.lastIndexOf("=");
    const id = entry.slice(0, at);
    if (at < 1 || at === entry.length - 1) throw new JobRadarError("INVALID_OPTION", `--revision must be <model id>=<commit>, not "${entry}"`);
    revisions[id] = entry.slice(at + 1);
  }
  const local = single("local");
  const path = single("dataset") ?? (local === undefined ? GOLDEN_DATASET : localDatasetPath(io.root ?? REPOSITORY_ROOT, local === "" ? undefined : local));
  return runCompareModels(
    {
      dataset: path,
      profile: single("profile"),
      stage,
      ks,
      fakeModels: values["fake-models"] === true,
      revisions,
      writeRecord: values["no-record"] !== true,
      recordDirectory: io.recordDirectory ?? DEFAULT_RECORD_DIRECTORY,
      date: (io.now ?? (() => new Date()))(),
      evalApp: appVersion(),
      createExtractor: io.models?.createExtractor,
      fetchJson: io.models?.fetchJson,
    },
    io.stdout,
  );
}

/** The options that only the matching task knows. */
const MATCHING_ONLY_OPTIONS = ["stage", "recall-k", "precision-k", "ndcg-k", "query-builder", "fusion-constant", "search", "update-baseline"] as const;

/** The options of a real run, for the two tasks that can ask a real model: the provider, its model and the cost ceiling. */
const REAL_RUN_OPTIONS = ["provider", "model"] as const;

async function runExplanation(values: Record<string, string | boolean | string[] | undefined>, io: EvalIo): Promise<number> {
  const foreign = MATCHING_ONLY_OPTIONS.find((name) => values[name] !== undefined);
  if (foreign !== undefined) throw new JobRadarError("INVALID_OPTION", `--${foreign} is an option of the matching task; drop it for --task explanation`);
  const provider = typeof values["provider"] === "string" ? values["provider"] : undefined;
  const model = typeof values["model"] === "string" ? values["model"] : undefined;
  if (provider === undefined && model !== undefined) throw new JobRadarError("INVALID_OPTION", "--model needs --provider: without one the explainer is the fake one");
  if (provider !== undefined && model === undefined) throw new JobRadarError("INVALID_OPTION", "--provider needs --model, a pinned model id");
  if (provider === undefined && values["judge-provider"] === undefined && values["cost-ceiling"] !== undefined) throw new JobRadarError("INVALID_OPTION", "--cost-ceiling needs --provider or --judge-provider: the fake explainer and the fake judge cost nothing");
  const ceiling = costCeiling({ limitUsd: costCeilingOf(typeof values["cost-ceiling"] === "string" ? values["cost-ceiling"] : undefined) });
  const dataset = typeof values["dataset"] === "string" ? values["dataset"] : typeof values["local"] === "string" ? localDatasetPath(io.root ?? REPOSITORY_ROOT, values["local"] === "" ? undefined : values["local"]) : undefined;
  const judgeProvider = values["judge-provider"];
  const judgeModel = values["judge-model"];
  if (typeof judgeProvider === "string" !== (typeof judgeModel === "string")) throw new JobRadarError("INVALID_OPTION", "--judge-provider and --judge-model go together");
  if (typeof judgeProvider === "string" && values["no-judge"] === true) throw new JobRadarError("INVALID_OPTION", "--no-judge takes no --judge-provider or --judge-model");
  const judge = typeof judgeProvider === "string" && typeof judgeModel === "string" ? { provider: oneOf("judge-provider", judgeProvider, MAIL_EVAL_PROVIDERS, "anthropic"), model: judgeModel } : values["no-judge"] === true ? ("off" as const) : undefined;
  const explainer =
    provider === undefined || model === undefined
      ? undefined
      : realExplanationModel({ provider: oneOf("provider", provider, MAIL_EVAL_PROVIDERS, "anthropic"), model, ceiling, ...(io.env === undefined ? {} : { env: io.env }), ...(io.transport === undefined ? {} : { transport: io.transport }), spawnClaude: io.spawnClaude });
  const realJudge = typeof judge === "object";
  const code = await runExplanationTask(
    {
      ...(explainer === undefined ? {} : { explainer }),
      ...(judge === undefined ? {} : { judge }),
      ...(io.env === undefined ? {} : { env: io.env }),
      ...(io.transport === undefined ? {} : { transport: io.transport }),
      ceiling,
      spawnClaude: io.spawnClaude,
      ...(dataset === undefined ? {} : { dataset }),
      ...(typeof values["profile"] === "string" ? { profile: values["profile"] } : {}),
      ...(typeof values["thresholds"] === "string" ? { thresholds: values["thresholds"] } : {}),
      writeRecord: values["no-record"] !== true,
      recordDirectory: io.recordDirectory ?? DEFAULT_RECORD_DIRECTORY,
      date: (io.now ?? (() => new Date()))(),
      evalApp: appVersion(),
    },
    io.stdout,
  );
  if (explainer !== undefined || realJudge) io.stdout(costLine(ceiling));
  return code;
}

async function runCv(values: Record<string, string | boolean | string[] | undefined>, io: EvalIo): Promise<number> {
  const foreign = [...MATCHING_ONLY_OPTIONS, ...REAL_RUN_OPTIONS, "cost-ceiling" as const].find((name) => values[name] !== undefined);
  if (foreign !== undefined) throw new JobRadarError("INVALID_OPTION", `--${foreign} is an option of another task; drop it for --task cv`);
  const dataset = typeof values["dataset"] === "string" ? values["dataset"] : typeof values["local"] === "string" ? localDatasetPath(io.root ?? REPOSITORY_ROOT, values["local"] === "" ? undefined : values["local"]) : undefined;
  return runCvTask(
    {
      ...(dataset === undefined ? {} : { dataset }),
      ...(typeof values["profile"] === "string" ? { profile: values["profile"] } : {}),
      ...(typeof values["thresholds"] === "string" ? { thresholds: values["thresholds"] } : {}),
      writeRecord: values["no-record"] !== true,
      recordDirectory: io.recordDirectory ?? DEFAULT_RECORD_DIRECTORY,
      date: (io.now ?? (() => new Date()))(),
      evalApp: appVersion(),
    },
    io.stdout,
  );
}

/** What a real run cost, against its ceiling. */
function costLine(ceiling: { spentUsd: number; limitUsd: number }): string {
  return `Cost: about ${ceiling.spentUsd.toFixed(4)} USD of the ceiling of ${ceiling.limitUsd.toFixed(2)} USD (the cost Claude Code reports where it ran, else reported tokens at the price table of the core; a model without a price is not sent).\n`;
}

async function runMail(values: Record<string, string | boolean | string[] | undefined>, io: EvalIo): Promise<number> {
  const foreign = [...MATCHING_ONLY_OPTIONS, "profile" as const].find((name) => values[name] !== undefined);
  if (foreign !== undefined) throw new JobRadarError("INVALID_OPTION", `--${foreign} is an option of another task; drop it for --task mail-classification`);
  const provider = typeof values["provider"] === "string" ? values["provider"] : undefined;
  const model = typeof values["model"] === "string" ? values["model"] : undefined;
  if (provider === undefined && model !== undefined) throw new JobRadarError("INVALID_OPTION", "--model needs --provider: without one the classifier is the fake one");
  if (provider !== undefined && model === undefined) throw new JobRadarError("INVALID_OPTION", "--provider needs --model, a pinned model id");
  if (provider === undefined && values["cost-ceiling"] !== undefined) throw new JobRadarError("INVALID_OPTION", "--cost-ceiling needs --provider: the fake classifier costs nothing");
  const ceiling = costCeiling({ limitUsd: costCeilingOf(typeof values["cost-ceiling"] === "string" ? values["cost-ceiling"] : undefined) });
  const dataset = typeof values["dataset"] === "string" ? values["dataset"] : typeof values["local"] === "string" ? localDatasetPath(io.root ?? REPOSITORY_ROOT, values["local"] === "" ? undefined : values["local"]) : undefined;
  const classifier =
    provider === undefined || model === undefined
      ? fakeMailClassifier()
      : realMailClassifier({ provider: oneOf("provider", provider, MAIL_EVAL_PROVIDERS, "anthropic"), model, ceiling, ...(io.env === undefined ? {} : { env: io.env }), ...(io.transport === undefined ? {} : { transport: io.transport }), spawnClaude: io.spawnClaude });
  const code = await runMailTask(
    {
      ...(dataset === undefined ? {} : { dataset }),
      ...(typeof values["thresholds"] === "string" ? { thresholds: values["thresholds"] } : {}),
      classifier,
      writeRecord: values["no-record"] !== true,
      recordDirectory: io.recordDirectory ?? DEFAULT_RECORD_DIRECTORY,
      date: (io.now ?? (() => new Date()))(),
      evalApp: appVersion(),
    },
    io.stdout,
  );
  if (!classifier.fake) io.stdout(costLine(ceiling));
  return code;
}

function appVersion(): string {
  const text = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const version: unknown = (JSON.parse(text) as { version?: unknown }).version;
  return typeof version === "string" ? version : "unknown";
}

/** Runs the evaluation and returns the exit code. */
export async function runEval(args: readonly string[], io: EvalIo): Promise<number> {
  try {
    return await run(args, io);
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      if (error.code === "COST_LIMIT_EXCEEDED") return 3;
      return error.code === "INVALID_OPTION" || error.code === "INVALID_CONFIG" || error.code === "UNAUTHORIZED" || error.code === "INVALID_LABEL" || error.code === "INVALID_PROFILE" ? 2 : 1;
    }
    if (error instanceof TypeError && "code" in error && typeof error.code === "string" && error.code.startsWith("ERR_PARSE_ARGS")) {
      io.stderr(`${error.message}\n${USAGE}`);
      return 2;
    }
    throw error;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  process.exitCode = await runEval(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
