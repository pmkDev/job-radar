import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { workspaceFolders } from "./architecture-rules.js";

const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;
const N8N_CLOUD_HOST = /\b[\w-]+\.app\.n8n\.cloud\b/g;
const BEARER_TOKEN = /\bBearer\s+[\w.~+/=-]{8,}/g;

/** Domains reserved for documentation (RFC 2606, RFC 6761): safe for invented addresses. */
const RESERVED_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|[\w-]+\.(?:example|test|invalid))$/i;

function textIssues(path: string, content: string): string[] {
  const emails = [...content.matchAll(EMAIL)]
    .filter(([, domain]) => !RESERVED_DOMAIN.test(domain ?? ""))
    .map(([address]) => `${path}: email address ${address}`);
  const hosts = [...content.matchAll(N8N_CLOUD_HOST)].map(([host]) => `${path}: n8n cloud URL ${host}`);
  const tokens = [...content.matchAll(BEARER_TOKEN)].map(() => `${path}: bearer token`);
  return [...emails, ...hosts, ...tokens];
}

function isNonEmpty(value: unknown): boolean {
  if (typeof value === "string") return value !== "";
  if (typeof value === "object" && value !== null) return Object.keys(value).length > 0;
  return false;
}

/** Walks parsed JSON and reports n8n data that ties an export to a real account or run. */
function n8nIssues(path: string, value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => n8nIssues(path, item));
  if (typeof value !== "object" || value === null) return [];
  const issues: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    if (key === "credentials" && typeof child === "object" && child !== null) {
      for (const type of Object.keys(child)) issues.push(`${path}: n8n credential reference ${type}`);
    } else if (key === "credentials" && isNonEmpty(child)) {
      issues.push(`${path}: n8n credential reference`);
    } else if ((key === "instanceId" || key === "webhookId" || key === "pinData") && isNonEmpty(child)) {
      issues.push(`${path}: n8n ${key}`);
    } else {
      issues.push(...n8nIssues(path, child));
    }
  }
  return issues;
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

/** Returns one line per suspected leak of personal data in a file meant for the public repo. */
export function findPrivacyIssues(path: string, content: string): string[] {
  return [...textIssues(path, content), ...n8nIssues(path, parseJson(content))];
}

function filesUnder(root: string, path: string): string[] {
  const absolute = join(root, path);
  if (!existsSync(absolute)) return [];
  if (statSync(absolute).isFile()) return [path];
  return readdirSync(absolute).flatMap((entry) => filesUnder(root, join(path, entry)));
}

/** Scans every file below `paths` (relative to `root`); missing paths are skipped. */
export function scanForPrivacyIssues(root: string, paths: readonly string[]): string[] {
  return paths
    .flatMap((path) => filesUnder(root, path))
    .flatMap((file) => findPrivacyIssues(file, readFileSync(join(root, file), "utf8")));
}

/** Everything published as sample data: examples, every test fixture and the example profile. */
export function sampleDataPaths(root: string): string[] {
  return [
    "examples",
    "test/fixtures",
    ...workspaceFolders(root).map((workspace) => posix.join(workspace, "test", "fixtures")),
    "profile.example.json",
  ];
}

const BEARER_VALUE = /\bBearer\s+(?=[\w.~+/=-]*\d)[\w.~+/=-]{16,}/i;
const KNOWN_TOKEN_PREFIX = /\b(?:(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/;
const KEY_ASSIGNMENT = /(?:api[_-]?key|apikey|token|secret|password|passwd)["']?\s*[:=]\s*["']?([\w\-./+=~]{16,})/gi;
/** Values that start with a word marking them as invented, or read from the environment, so that tests and docs can show a key without having one. */
const INVENTED_VALUE = /^(?:invented|example|placeholder|dummy|fake|your)\b|^process\./i;

/** Returns one line per API key, token or bearer value in a file; the value itself is never printed. */
export function findSecretIssues(path: string, content: string): string[] {
  const issues: string[] = [];
  if (BEARER_VALUE.test(content)) issues.push(`${path}: bearer value`);
  const values = [...content.matchAll(KEY_ASSIGNMENT)].map(([, value]) => value ?? "");
  if (values.some((value) => /\d/.test(value) && !INVENTED_VALUE.test(value))) issues.push(`${path}: API key value`);
  if (KNOWN_TOKEN_PREFIX.test(content)) issues.push(`${path}: token with a known prefix`);
  return issues;
}

/** Reports a JSON file that holds a snapshot of jobs: a list of jobs next to a list of source statuses. */
export function findJobDataIssues(path: string, content: string): string[] {
  const parsed = parseJson(content);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
  const record = parsed as Record<string, unknown>;
  return Array.isArray(record["jobs"]) && Array.isArray(record["sources"]) ? [`${path}: job snapshot`] : [];
}

/** Whether a tracked path is invented sample data: a file below a `test/fixtures` folder. */
function isFixturePath(path: string): boolean {
  return /(?:^|\/)test\/fixtures\//.test(path);
}

function isLabelDataset(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { schemaVersion, criteria, labels } = value as Record<string, unknown>;
  if (typeof schemaVersion !== "number" || !Array.isArray(labels)) return false;
  // An empty list counts only with the criteria next to it, so that other files with a version and a list of labels are left alone.
  if (labels.length === 0 && typeof criteria !== "string") return false;
  return labels.every((label) => typeof label === "object" && label !== null && "rating" in label && "snapshot" in label);
}

/**
 * Whether the text of a file holds a label dataset: a schema version and labels that each hold a rating and a frozen posting,
 * either as the file of its own or as the `labels` section of an export of all data.
 */
export function isLabelDatasetText(content: string): boolean {
  const value = parseJson(content);
  if (isLabelDataset(value)) return true;
  const stores = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["stores"] : undefined;
  return typeof stores === "object" && stores !== null && isLabelDataset((stores as Record<string, unknown>)["labels"]);
}

function isApplicationHistory(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { schemaVersion, applications, outcomes } = value as Record<string, unknown>;
  if (typeof schemaVersion !== "number") return false;
  // Applications hold their events and a frozen posting; outcomes hold an outcome class and a frozen posting. An empty list is no evidence.
  const holds = (list: unknown, ...keys: string[]): boolean =>
    Array.isArray(list) && list.length > 0 && list.every((item) => typeof item === "object" && item !== null && keys.every((key) => key in item));
  return holds(applications, "events", "snapshot") || holds(outcomes, "outcome", "snapshot");
}

/**
 * Whether the text of a file holds the user's application history: the applications (the file of the application store, or the
 * `applications` section of an export of all data) or the outcome dataset made from them. Both hold frozen postings and what
 * became of each application.
 */
export function isApplicationHistoryText(content: string): boolean {
  const value = parseJson(content);
  if (isApplicationHistory(value)) return true;
  const stores = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["stores"] : undefined;
  return typeof stores === "object" && stores !== null && isApplicationHistory((stores as Record<string, unknown>)["applications"]);
}

/**
 * Reports a tracked label dataset (the export of the user's ratings) or application history (applications, outcomes) outside
 * the invented fixtures, and anything tracked in the local dataset folder. `read` returns the text of a tracked file.
 */
export function findDatasetIssues(trackedPaths: readonly string[], read: (path: string) => string): string[] {
  return trackedPaths.flatMap((path) => {
    if (path.startsWith("datasets/local/")) return [`${path}: local dataset must not be tracked`];
    if (!path.endsWith(".json") || isFixturePath(path)) return [];
    const content = read(path);
    if (isLabelDatasetText(content)) return [`${path}: label dataset outside the invented fixtures`];
    return isApplicationHistoryText(content) ? [`${path}: application history outside the invented fixtures`] : [];
  });
}

/** Scans every file below `paths` (relative to `root`) for API keys, tokens and bearer values; missing paths are skipped. */
export function scanForSecretIssues(root: string, paths: readonly string[]): string[] {
  return paths.flatMap((path) => filesUnder(root, path)).flatMap((file) => findSecretIssues(file, readFileSync(join(root, file), "utf8")));
}

function localDataKind(path: string): string | undefined {
  const name = posix.basename(path);
  if (path.split("/").includes(".job-radar")) return "local data";
  if (/^companies(\..+)?\.json$/.test(name)) return "company list";
  // The two examples hold no key: `.env.example` has empty values, `.env.docker.example` only settings (a test checks both).
  if (/^\.env(\..+)?$/.test(name) && name !== ".env.example" && name !== ".env.docker.example") return "environment file";
  if (name === "profile.local.json") return "local profile";
  return undefined;
}

/** Reports tracked paths that belong on the user's machine only: snapshots, caches, company lists, environment and profile files. */
export function findLocalDataPathIssues(trackedPaths: readonly string[]): string[] {
  return trackedPaths.flatMap((path) => {
    const kind = localDataKind(path);
    return kind ? [`${path}: ${kind} must not be tracked`] : [];
  });
}

/** The only keys a committed eval baseline may hold at the top level: aggregate numbers, models, versions and the date. */
const BASELINE_KEYS = ["schemaVersion", "date", "stage", "ks", "runSchemaVersion", "labelSchema", "profileSchema", "models", "embeddingModel", "promptVersion", "dataset", "metrics"];
const BASELINE_DATASET_KEYS = ["labels", "postings", "sha256"];
const BASELINE_METRIC_KEYS = ["recall", "precision", "ndcg", "mrr"];

function isFiniteNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Reports a committed eval baseline (`apps/eval/baselines/*.json`, not the deviation thresholds beside it) that holds more than
 * aggregate numbers, models and dates, or that was not measured on the invented golden dataset (`goldenSha256`, the hash of its labels file).
 */
export function findBaselineIssues(path: string, content: string, goldenSha256: string): string[] {
  const value = parseJson(content);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${path}: baseline is not a JSON object`];
  const baseline = value as Record<string, unknown>;
  const issues = Object.keys(baseline).filter((key) => !BASELINE_KEYS.includes(key)).map((key) => `${path}: baseline key ${key} is not allowed`);
  const dataset = baseline["dataset"];
  if (typeof dataset !== "object" || dataset === null) {
    issues.push(`${path}: baseline has no dataset`);
  } else {
    const fields = dataset as Record<string, unknown>;
    issues.push(...Object.keys(fields).filter((key) => !BASELINE_DATASET_KEYS.includes(key)).map((key) => `${path}: baseline dataset key ${key} is not allowed`));
    if (fields["sha256"] !== goldenSha256) issues.push(`${path}: baseline was not measured on the invented golden dataset`);
  }
  const metrics = baseline["metrics"];
  if (typeof metrics !== "object" || metrics === null || Array.isArray(metrics)) {
    issues.push(`${path}: baseline has no metrics`);
  } else {
    for (const [id, entry] of Object.entries(metrics)) {
      const fields = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : {};
      for (const [key, number] of Object.entries(fields)) {
        if (!BASELINE_METRIC_KEYS.includes(key) || !isFiniteNumber(number)) issues.push(`${path}: baseline metric ${id}.${key} is not a number of a known metric`);
      }
    }
  }
  const models = baseline["models"];
  if (!Array.isArray(models) || models.some((model) => typeof model !== "string" || model.length > 80 || /\s/.test(model))) issues.push(`${path}: baseline models must be short model names`);
  return issues;
}
