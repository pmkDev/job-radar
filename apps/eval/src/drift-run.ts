import { JobRadarError } from "@job-radar/core";
import { METRIC_NAMES, EVAL_STAGES, type StageModel } from "./evaluate.js";
import type { ModelTransport } from "./eval-provider.js";
import type { ComparableRun, RecordedMetrics } from "./baseline.js";

const MODEL_TRANSPORTS: readonly ModelTransport[] = ["api", "claude-code", "local", "fake"];

/** What the drift check reads of a run record file: the metrics to compare and the models and versions to name. */
export interface DriftRun extends ComparableRun {
  date: string;
  stageModels: StageModel[];
  promptVersion: string | null;
  embeddingModel: string | null;
}

type Fields = Record<string, unknown>;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid run record: ${where}: ${detail}`);

function fieldsAt(where: string, value: unknown): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(where, "expected an object");
  return value as Fields;
}

function listAt(where: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) throw invalid(where, "expected a list");
  return value;
}

function textAt(where: string, value: unknown): string {
  if (typeof value !== "string" || value === "") throw invalid(where, "expected a non-empty string");
  return value;
}

function countAt(where: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw invalid(where, "expected a whole number of 1 or more");
  return value;
}

function metricsAt(where: string, value: unknown): RecordedMetrics {
  const fields = fieldsAt(where, value);
  const metrics: RecordedMetrics = {};
  for (const name of METRIC_NAMES) {
    const metric = fields[name];
    if (metric === undefined || metric === null) continue;
    if (typeof metric !== "number" || !Number.isFinite(metric) || metric < 0 || metric > 1) throw invalid(`${where}.${name}`, "expected a number from 0 to 1");
    metrics[name] = metric;
  }
  return metrics;
}

function stageModelAt(where: string, value: unknown): StageModel {
  const fields = fieldsAt(where, value);
  const stage = fields["stage"] === "dense" || fields["stage"] === "reranking" ? fields["stage"] : undefined;
  const kind = fields["kind"] === "real" || fields["kind"] === "fake" ? fields["kind"] : undefined;
  if (stage === undefined || kind === undefined) throw invalid(where, "expected a stage (dense or reranking) and a kind (real or fake)");
  const provider = textAt(`${where}.provider`, fields["provider"]);
  const transport = MODEL_TRANSPORTS.find((candidate) => candidate === fields["transport"]);
  if (fields["transport"] !== undefined && transport === undefined) throw invalid(`${where}.transport`, `expected one of ${MODEL_TRANSPORTS.join(", ")}`);
  // A record written before the transport was recorded: the fake model, a local model, or the API.
  const inferred: ModelTransport = kind === "fake" ? "fake" : provider === "browser" || provider === "ollama" ? "local" : "api";
  return { stage, kind, provider, model: textAt(`${where}.model`, fields["model"]), transport: transport ?? inferred };
}

/** The run of a record file's text. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseDriftRunText(text: string): DriftRun {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("record", "the file is not valid JSON");
  }
  const fields = fieldsAt("record", value);
  if (fields["task"] !== undefined) throw invalid("task", "this is the record of another task than the matching one");
  if (fields["search"] !== null && fields["search"] !== undefined) throw invalid("search", "a parameter search is no plain measurement");
  const date = textAt("date", fields["date"]);
  if (Number.isNaN(Date.parse(date))) throw invalid("date", "expected an ISO 8601 date");
  const stage = EVAL_STAGES.find((candidate) => candidate === fields["stage"]);
  if (stage === undefined) throw invalid("stage", `expected one of ${EVAL_STAGES.join(", ")}`);
  const ks = fieldsAt("ks", fields["ks"]);
  const dataset = fieldsAt("dataset", fields["dataset"]);
  const sha256 = textAt("dataset.sha256", dataset["sha256"]);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw invalid("dataset.sha256", "expected a SHA-256 in hex");
  const versions = fieldsAt("versions", fields["versions"]);
  const nullableText = (name: string): string | null => (fields[name] === null || fields[name] === undefined ? null : textAt(name, fields[name]));
  return {
    schemaVersion: countAt("schemaVersion", fields["schemaVersion"]),
    date,
    stage,
    ks: { recall: countAt("ks.recall", ks["recall"]), precision: countAt("ks.precision", ks["precision"]), ndcg: countAt("ks.ndcg", ks["ndcg"]) },
    dataset: { sha256 },
    versions: { labelSchema: countAt("versions.labelSchema", versions["labelSchema"]), profileSchema: countAt("versions.profileSchema", versions["profileSchema"]) },
    stageModels: listAt("stageModels", fields["stageModels"]).map((entry, index) => stageModelAt(`stageModels[${index}]`, entry)),
    promptVersion: nullableText("promptVersion"),
    embeddingModel: nullableText("embeddingModel"),
    variants: listAt("variants", fields["variants"]).map((entry, index) => {
      const variant = fieldsAt(`variants[${index}]`, entry);
      return { variantId: textAt(`variants[${index}].variantId`, variant["variantId"]), metrics: metricsAt(`variants[${index}].metrics`, variant["metrics"]) };
    }),
    mean: metricsAt("mean", fields["mean"]),
  };
}
