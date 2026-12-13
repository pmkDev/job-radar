import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { JobRadarError } from "@job-radar/core";
import { EVAL_STAGES, FUSED_RANKINGS, type FusedRanking } from "./evaluate.js";
import { DEFAULT_RECORD_DIRECTORY } from "./eval.js";

/**
 * The results table: aggregate numbers of local runs on the real dataset in a form the maintainer can commit.
 * It is built from run records through a whitelist. Every field it prints is read by name and checked against a
 * strict shape, so nothing else of a record (and nothing a record might hold by mistake) can reach it: no posting, no
 * rating of a posting, no profile and no criteria text. A table row holds the stage, the variant label, the metrics and
 * their K, the model names, the run date and the size of the dataset.
 */

/** The file name of the committed table, in the runner's folder. */
export const RESULTS_TABLE_FILE = "RESULTS.md";

/** A label or a model name is a short token of this alphabet; a record holding anything else is refused, never printed. */
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,79}$/;

const NUMBER_NAMES = ["recall", "precision", "ndcg", "mrr"] as const;

/** The metrics of one row; undefined where the run could not define them (no posting rated high enough). */
interface RowMetrics {
  recall: number | undefined;
  precision: number;
  ndcg: number | undefined;
  mrr: number;
}

export interface ResultsRow {
  /** `YYYY-MM-DD`, UTC. */
  date: string;
  stage: string;
  /** A variant label of the profile, or `mean`. */
  variant: string;
  metrics: RowMetrics;
  ks: { recall: number; precision: number; ndcg: number };
  /** The names of the models behind the ranking (none for BM25). */
  models: string[];
  labels: number;
  postings: number;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid run record: ${where}: ${detail}`);

function fieldsAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function arrayAt(where: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) throw invalid(where, "expected a list");
  return value;
}

function tokenAt(where: string, value: unknown): string {
  if (typeof value !== "string" || !TOKEN.test(value)) throw invalid(where, "expected a short name of letters, digits and . _ : @ + -");
  return value;
}

function countAt(where: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(where, "expected a whole number of 0 or more");
  return value;
}

function unitAt(where: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw invalid(where, "expected a number from 0 to 1");
  return value;
}

function metricsAt(where: string, value: unknown): RowMetrics {
  const fields = fieldsAt(where, value);
  const optional = (name: (typeof NUMBER_NAMES)[number]): number | undefined => (fields[name] === undefined || fields[name] === null ? undefined : unitAt(`${where}.${name}`, fields[name]));
  return { recall: optional("recall"), precision: unitAt(`${where}.precision`, fields["precision"]), ndcg: optional("ndcg"), mrr: unitAt(`${where}.mrr`, fields["mrr"]) };
}

function dateAt(where: string, value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) || Number.isNaN(Date.parse(value))) throw invalid(where, "expected an ISO 8601 UTC date");
  return value.slice(0, 10);
}

function variantRows(where: string, value: unknown): Array<{ variant: string; metrics: RowMetrics }> {
  return arrayAt(where, value).map((entry, index) => {
    const fields = fieldsAt(`${where}[${index}]`, entry);
    return { variant: tokenAt(`${where}[${index}].variantId`, fields["variantId"]), metrics: metricsAt(`${where}[${index}].metrics`, fields["metrics"]) };
  });
}

/** The rows of one run record text (none for a record of the explanation, the mail classification or the CV task). Throws `INVALID_CONFIG` naming the field at fault. */
export function parseRunRecordRows(text: string): ResultsRow[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("record", "the file is not valid JSON");
  }
  const record = fieldsAt("record", value);
  // The records of the explanation and the mail classification tasks have no ranking metrics: they add no row.
  if (record["task"] === "explanation" || record["task"] === "mail-classification" || record["task"] === "cv") return [];
  const date = dateAt("date", record["date"]);
  const stageName = EVAL_STAGES.find((candidate) => candidate === record["stage"]);
  if (stageName === undefined) throw invalid("stage", `expected one of ${EVAL_STAGES.join(", ")}`);
  const ks = fieldsAt("ks", record["ks"]);
  const rowKs = { recall: countAt("ks.recall", ks["recall"]), precision: countAt("ks.precision", ks["precision"]), ndcg: countAt("ks.ndcg", ks["ndcg"]) };
  const dataset = fieldsAt("dataset", record["dataset"]);
  const size = { labels: countAt("dataset.labels", dataset["labels"]), postings: countAt("dataset.postings", dataset["postings"]) };
  const rerankers = arrayAt("models", record["models"]).map((model, index) => tokenAt(`models[${index}]`, model));
  const embedding = record["embeddingModel"] === null || record["embeddingModel"] === undefined ? undefined : tokenAt("embeddingModel", record["embeddingModel"]);
  const searched = record["search"] !== null && record["search"] !== undefined;
  const prefix = stageName.startsWith("hard-filters+") ? "hard-filters+" : "";
  const suffix = searched ? " (search, test set)" : "";

  const rowsOf = (stage: string, models: string[], variants: ReturnType<typeof variantRows>, mean: RowMetrics): ResultsRow[] =>
    [...variants, { variant: "mean", metrics: mean }].map(({ variant, metrics }) => ({ date, stage: `${stage}${suffix}`, variant, metrics, ks: rowKs, models, labels: size.labels, postings: size.postings }));

  if (record["rankings"] !== null && record["rankings"] !== undefined) {
    return arrayAt("rankings", record["rankings"]).flatMap((entry, index) => {
      const fields = fieldsAt(`rankings[${index}]`, entry);
      const ranking = FUSED_RANKINGS.find((candidate): candidate is FusedRanking => candidate === fields["ranking"]);
      if (ranking === undefined) throw invalid(`rankings[${index}].ranking`, `expected one of ${FUSED_RANKINGS.join(", ")}`);
      const models = ranking === "bm25" ? [] : [...(embedding === undefined ? [] : [embedding]), ...(ranking === "reranked" ? rerankers : [])];
      return rowsOf(`${prefix}${ranking}`, models, variantRows(`rankings[${index}].variants`, fields["variants"]), metricsAt(`rankings[${index}].mean`, fields["mean"]));
    });
  }
  const models = [...(embedding === undefined ? [] : [embedding]), ...rerankers];
  return rowsOf(stageName, models, variantRows("variants", record["variants"]), metricsAt("mean", record["mean"]));
}

const HEADER = ["Date", "Stage", "Variant", "K (recall/precision/nDCG)", "Recall", "Precision", "nDCG", "MRR", "Models", "Labels", "Postings"] as const;

const number = (value: number | undefined): string => (value === undefined ? "n/a" : value.toFixed(3));

const cells = (row: ResultsRow): string[] => [
  row.date,
  row.stage,
  row.variant,
  `${row.ks.recall}/${row.ks.precision}/${row.ks.ndcg}`,
  number(row.metrics.recall),
  number(row.metrics.precision),
  number(row.metrics.ndcg),
  number(row.metrics.mrr),
  row.models.length === 0 ? "none" : row.models.join(", "),
  String(row.labels),
  String(row.postings),
];

const line = (values: readonly string[]): string => `| ${values.join(" | ")} |`;

/** The Markdown of the table: the same text above and below an empty body, so the committed layout is the one the command fills. */
export function formatResultsTable(rows: readonly ResultsRow[]): string {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  return [
    "# Evaluation results",
    "",
    "Aggregate metrics of local evaluation runs. The numbers come from the maintainer's own ratings of real postings (the private dataset), not from a public benchmark: they say how well a stage ranks for one person's profile and criteria, and may not carry over to anyone else.",
    "",
    "A row holds the stage, a variant label, the metrics with their K, the names of the models, the run date and the size of the dataset (ratings and distinct postings). It holds no posting, no rating of a posting, no profile and no criteria text. Produce it with `npm run results-table` (see the README of `apps/eval`).",
    "",
    line(HEADER),
    line(HEADER.map(() => "---")),
    ...sorted.map((row) => line(cells(row))),
    "",
  ].join("\n");
}

export interface ResultsTableIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const USAGE = `usage: results-table [--records <folder>] [--out <file>]
  Builds the results table (aggregate metrics, model names, run dates and the dataset size; no posting, rating of a posting, profile or criteria text) from the run records in a folder.
  --records  the folder of run records (default ${DEFAULT_RECORD_DIRECTORY}).
  --out      write the table to this file (the committed table is apps/eval/${RESULTS_TABLE_FILE}); without it the table goes to the output.
  Exit code: 0 success, 2 wrong usage or an invalid record.
`;

function recordFiles(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Cannot read the run records in ${folder}`, { cause: error });
  }
}

/** Runs the command and returns the exit code. */
export function runResultsTable(args: readonly string[], io: ResultsTableIo): number {
  try {
    const { values } = parseArgs({ args: [...args], options: { records: { type: "string" }, out: { type: "string" } }, allowPositionals: false });
    const folder = resolve(values.records ?? DEFAULT_RECORD_DIRECTORY);
    const names = recordFiles(folder);
    const rows = names.flatMap((name) => {
      try {
        return parseRunRecordRows(readFileSync(join(folder, name), "utf8"));
      } catch (error) {
        if (error instanceof JobRadarError) throw new JobRadarError(error.code, `${name}: ${error.message}`, { cause: error });
        throw error;
      }
    });
    const table = formatResultsTable(rows);
    if (values.out === undefined) io.stdout(table);
    else {
      mkdirSync(dirname(resolve(values.out)), { recursive: true });
      writeFileSync(resolve(values.out), table);
      io.stdout(`Results table: ${resolve(values.out)} (${rows.length} rows from ${names.length} run records)\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return 2;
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
  process.exitCode = runResultsTable(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
