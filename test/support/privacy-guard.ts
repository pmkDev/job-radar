const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;

/** Domains reserved for documentation (RFC 2606, RFC 6761): safe for invented addresses. */
const RESERVED_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|[\w-]+\.(?:example|test|invalid))$/i;

function emailIssues(path: string, content: string): string[] {
  return [...content.matchAll(EMAIL)]
    .filter(([, domain]) => !RESERVED_DOMAIN.test(domain ?? ""))
    .map(([address]) => `${path}: email address ${address}`);
}

/** Walks parsed JSON and reports n8n data that ties an export to a real account. */
function n8nIssues(path: string, value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => n8nIssues(path, item));
  if (typeof value !== "object" || value === null) return [];
  const issues: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    if (key === "credentials" && typeof child === "object" && child !== null) {
      for (const type of Object.keys(child)) issues.push(`${path}: n8n credential reference ${type}`);
    } else if (key === "instanceId" && typeof child === "string" && child !== "") {
      issues.push(`${path}: n8n instanceId`);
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
  return [...emailIssues(path, content), ...n8nIssues(path, parseJson(content))];
}
