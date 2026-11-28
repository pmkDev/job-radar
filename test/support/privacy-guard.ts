import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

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
