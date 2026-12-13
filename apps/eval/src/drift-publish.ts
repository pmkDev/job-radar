import { JobRadarError } from "@job-radar/core";
import { DRIFT_ISSUE_MARKER, type DriftIssue } from "./drift-issue.js";

export interface PublishOptions {
  /** `owner/name`. */
  repo: string;
  /** The repository token; never printed. Not needed for a dry run. */
  token?: string | undefined;
  dryRun: boolean;
  /** The HTTP function; tests pass a scripted one. */
  fetchFn?: typeof fetch;
}

export type PublishOutcome = { action: "would-open-or-update" } | { action: "opened" | "updated"; number: number };

const API = "https://api.github.com";
const MAX_PAGES = 5;

async function call(options: PublishOptions, method: string, path: string, body?: unknown): Promise<unknown> {
  const fetchFn = options.fetchFn ?? fetch;
  const response = await fetchFn(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${options.token ?? ""}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  // The status only: a response body could echo the request, and nothing here may print the token.
  if (!response.ok) throw new JobRadarError("NETWORK", `GitHub answered ${response.status} for ${method} ${path}`);
  return response.json();
}

function numberAndBody(value: unknown): { number: number; body: string; isPullRequest: boolean } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Record<string, unknown>;
  if (typeof fields["number"] !== "number") return undefined;
  return { number: fields["number"], body: typeof fields["body"] === "string" ? fields["body"] : "", isPullRequest: "pull_request" in fields };
}

async function findOpenDriftIssue(options: PublishOptions): Promise<number | undefined> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const list = await call(options, "GET", `/repos/${options.repo}/issues?state=open&per_page=100&page=${page}`);
    if (!Array.isArray(list)) throw new JobRadarError("UNEXPECTED_RESPONSE", "GitHub answered the issue list with something else than a list");
    const found = list.map(numberAndBody).find((issue) => issue !== undefined && !issue.isPullRequest && issue.body.startsWith(DRIFT_ISSUE_MARKER));
    if (found !== undefined) return found.number;
    if (list.length < 100) return undefined;
  }
  return undefined;
}

/** Opens the drift issue, or updates the open one that carries the marker (a repeat of the deviation never opens a second). A dry run calls nothing. */
export async function publishDriftIssue(issue: DriftIssue, options: PublishOptions): Promise<PublishOutcome> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(options.repo)) throw new JobRadarError("INVALID_OPTION", "--repo must be <owner>/<name>");
  if (options.dryRun) return { action: "would-open-or-update" };
  if (options.token === undefined || options.token === "") throw new JobRadarError("INVALID_OPTION", "Publishing needs the repository token in GH_TOKEN");
  const existing = await findOpenDriftIssue(options);
  if (existing !== undefined) {
    await call(options, "PATCH", `/repos/${options.repo}/issues/${existing}`, { title: issue.title, body: issue.body });
    return { action: "updated", number: existing };
  }
  const created = numberAndBody(await call(options, "POST", `/repos/${options.repo}/issues`, { title: issue.title, body: issue.body }));
  if (created === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "GitHub did not return the number of the new issue");
  return { action: "opened", number: created.number };
}
