// Keeps the generated part of ROADMAP.md in step with the GitHub issues: the open specs with their ticket progress
// and the issues that wait for a person. The hand-written parts (Done, In progress, Next, Later) stay hand-written,
// because "Done" needs an honest summary of what is implemented and tested; the weekly check opens an issue that
// lists what to update.
//
//   npm run roadmap                                        rewrites the generated part of ROADMAP.md
//   npm run roadmap -- check --issue-file roadmap-issue.json
//       compares the generated part with the issues, prints the result and writes the issue text (stale or not)
//   npm run roadmap -- publish --issue-file roadmap-issue.json
//       opens or updates the "roadmap is out of date" issue, or closes it when the roadmap is up to date
//
// Reads the public issues of the repository (`--repo`, else GITHUB_REPOSITORY, else pmkDev/job-radar), with
// GH_TOKEN or GITHUB_TOKEN when set. `publish` needs a token with issue write access. Prints no token.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const START_MARKER = "<!-- roadmap:open-work:start -->";
export const END_MARKER = "<!-- roadmap:open-work:end -->";
export const STALE_ISSUE_TITLE = "Roadmap is out of date";
const SPEC_LABEL = "enhancement";
const DECISION_LABEL = "ready-for-human";

export interface RoadmapIssue {
  number: number;
  title: string;
  labels: readonly string[];
  /** Sub-issues as GitHub counts them, when the issue has any. */
  subIssues?: { total: number; completed: number };
}

export interface MergedPull {
  number: number;
  title: string;
  mergedAt: string;
}

export interface StaleIssueText {
  stale: boolean;
  title: string;
  body: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The issues of a GitHub REST issue list; pull requests (which the list also returns) and malformed entries are left out. */
export function parseIssues(json: unknown): RoadmapIssue[] {
  if (!Array.isArray(json)) return [];
  const issues: RoadmapIssue[] = [];
  for (const item of json) {
    if (!isRecord(item) || "pull_request" in item) continue;
    const { number, title, labels, sub_issues_summary: summary } = item;
    if (typeof number !== "number" || typeof title !== "string") continue;
    const names = Array.isArray(labels)
      ? labels.flatMap((label) => (isRecord(label) && typeof label.name === "string" ? [label.name] : []))
      : [];
    const issue: RoadmapIssue = { number, title, labels: names };
    if (isRecord(summary) && typeof summary.total === "number" && typeof summary.completed === "number" && summary.total > 0) {
      issue.subIssues = { total: summary.total, completed: summary.completed };
    }
    issues.push(issue);
  }
  return issues;
}

/** The merged pull requests of a GitHub REST pull list, merged after `since` (ISO time). */
export function parseMergedPulls(json: unknown, since: string): MergedPull[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((item): MergedPull[] => {
    if (!isRecord(item)) return [];
    const { number, title, merged_at: mergedAt } = item;
    if (typeof number !== "number" || typeof title !== "string" || typeof mergedAt !== "string") return [];
    return mergedAt > since ? [{ number, title, mergedAt }] : [];
  });
}

function issueLink(repo: string, issue: { number: number; title: string }): string {
  // Square brackets in a title would end the link text early.
  const title = issue.title.replace(/[[\]]/g, "");
  return `[#${issue.number}](https://github.com/${repo}/issues/${issue.number}) ${title}`;
}

/** The generated block, markers included. Sorted by issue number, so the same issues give the same text. */
export function renderOpenWork(repo: string, issues: readonly RoadmapIssue[]): string {
  const byNumber = [...issues].sort((a, b) => a.number - b.number);
  const specs = byNumber.filter((issue) => issue.labels.includes(SPEC_LABEL));
  const decisions = byNumber.filter((issue) => issue.labels.includes(DECISION_LABEL));
  const specLine = (issue: RoadmapIssue): string => {
    const progress = issue.subIssues ? ` (${issue.subIssues.completed} of ${issue.subIssues.total} tickets closed)` : "";
    return `- ${issueLink(repo, issue)}${progress}`;
  };
  return [
    START_MARKER,
    "_Generated from the open GitHub issues by `npm run roadmap`; do not edit by hand. A weekly workflow opens an issue when this part no longer matches the issues._",
    "",
    `**Open specs** (label \`${SPEC_LABEL}\`):`,
    "",
    ...(specs.length > 0 ? specs.map(specLine) : ["- None."]),
    "",
    `**Waiting for a decision or a manual step** (label \`${DECISION_LABEL}\`):`,
    "",
    ...(decisions.length > 0 ? decisions.map((issue) => `- ${issueLink(repo, issue)}`) : ["- None."]),
    END_MARKER,
  ].join("\n");
}

/** Replaces the generated block of the roadmap; `found` is false when the markers are missing or out of order. */
export function replaceOpenWork(roadmap: string, block: string): { text: string; found: boolean } {
  const start = roadmap.indexOf(START_MARKER);
  const end = roadmap.indexOf(END_MARKER);
  if (start < 0 || end < start) return { text: roadmap, found: false };
  return { text: roadmap.slice(0, start) + block + roadmap.slice(end + END_MARKER.length), found: true };
}

/**
 * The text of the "roadmap is out of date" issue. The roadmap is stale when its generated block differs from the
 * issues; the pull requests merged since its last change are listed so that "Done" and "In progress" can be checked too.
 */
export function staleIssueText(input: {
  repo: string;
  roadmap: string;
  issues: readonly RoadmapIssue[];
  lastRoadmapChange: string;
  mergedSince: readonly MergedPull[];
  runUrl?: string;
}): StaleIssueText {
  const expected = renderOpenWork(input.repo, input.issues);
  const { text, found } = replaceOpenWork(input.roadmap, expected);
  const stale = !found || text !== input.roadmap;
  const pulls = [...input.mergedSince].sort((a, b) => a.number - b.number);
  const body = [
    found
      ? "The generated part of `ROADMAP.md` no longer matches the open GitHub issues (open specs, or issues waiting for a person)."
      : "`ROADMAP.md` has no generated part (the markers are missing).",
    "",
    "## To do",
    "",
    "- [ ] Run `npm run roadmap` and commit the regenerated part.",
    "- [ ] Check \"Done\" and \"In progress\" against the pull requests below: add what is implemented and tested, move what was finished, drop what is no longer true.",
    "- [ ] Open the pull request with `Closes` for this issue.",
    "",
    `## Pull requests merged since \`ROADMAP.md\` last changed (${input.lastRoadmapChange.slice(0, 10)})`,
    "",
    ...(pulls.length > 0 ? pulls.map((pull) => `- ${issueLink(input.repo, pull)}`) : ["- None."]),
    ...(input.runUrl ? ["", `Found by the weekly roadmap check: ${input.runUrl}`] : []),
  ].join("\n");
  return { stale, title: STALE_ISSUE_TITLE, body };
}

// ---- I/O ----------------------------------------------------------------------------------------------------------

interface Options {
  command: string;
  repo: string;
  issueFile?: string;
  runUrl?: string;
}

function parseArgs(argv: readonly string[]): Options {
  const value = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const command = argv[0] && !argv[0].startsWith("--") ? argv[0] : "write";
  const options: Options = { command, repo: value("--repo") ?? process.env.GITHUB_REPOSITORY ?? "pmkDev/job-radar" };
  const issueFile = value("--issue-file");
  if (issueFile) options.issueFile = issueFile;
  const runUrl = value("--run-url");
  if (runUrl) options.runUrl = runUrl;
  return options;
}

async function github(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`https://api.github.com/${path}`, { ...init, headers });
  if (!response.ok) {
    process.stderr.write(`roadmap: GitHub answered ${response.status} for ${init.method ?? "GET"} /${path.split("?")[0] ?? ""}\n`);
    process.exit(2);
  }
  return response.status === 204 ? undefined : response.json();
}

async function openIssues(repo: string): Promise<RoadmapIssue[]> {
  const issues: RoadmapIssue[] = [];
  for (let page = 1; page <= 10; page++) {
    const json = await github(`repos/${repo}/issues?state=open&per_page=100&page=${page}`);
    issues.push(...parseIssues(json));
    if (!Array.isArray(json) || json.length < 100) break;
  }
  return issues;
}

async function lastRoadmapChange(repo: string): Promise<string> {
  const json = await github(`repos/${repo}/commits?path=ROADMAP.md&per_page=1`);
  const first: unknown = Array.isArray(json) ? json[0] : undefined;
  const commit = isRecord(first) && isRecord(first.commit) ? first.commit : undefined;
  const committer = commit && isRecord(commit.committer) ? commit.committer : undefined;
  return committer && typeof committer.date === "string" ? committer.date : new Date(0).toISOString();
}

async function mergedSince(repo: string, since: string): Promise<MergedPull[]> {
  const pulls: MergedPull[] = [];
  for (let page = 1; page <= 5; page++) {
    const json = await github(`repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    pulls.push(...parseMergedPulls(json, since));
    if (!Array.isArray(json) || json.length < 100) break;
  }
  return pulls;
}

async function publish(repo: string, issue: StaleIssueText): Promise<void> {
  const json = await github(`repos/${repo}/issues?state=open&per_page=100&creator=github-actions%5Bbot%5D`);
  const open = Array.isArray(json)
    ? json.find((item) => isRecord(item) && !("pull_request" in item) && item.title === issue.title)
    : undefined;
  const number = isRecord(open) && typeof open.number === "number" ? open.number : undefined;
  if (!issue.stale) {
    if (number === undefined) return void process.stdout.write("roadmap: up to date, no issue open\n");
    await github(`repos/${repo}/issues/${number}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: "The roadmap check found the roadmap up to date again; closing." }),
    });
    await github(`repos/${repo}/issues/${number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
    return void process.stdout.write(`roadmap: up to date, closed #${number}\n`);
  }
  if (number !== undefined) {
    await github(`repos/${repo}/issues/${number}`, { method: "PATCH", body: JSON.stringify({ body: issue.body }) });
    return void process.stdout.write(`roadmap: out of date, updated #${number}\n`);
  }
  const created = await github(`repos/${repo}/issues`, {
    method: "POST",
    body: JSON.stringify({ title: issue.title, body: issue.body, labels: ["ready-for-agent"] }),
  });
  process.stdout.write(`roadmap: out of date, opened #${isRecord(created) ? String(created.number) : "?"}\n`);
}

function readIssueFile(path: string): StaleIssueText | undefined {
  const json: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(json) || typeof json.stale !== "boolean" || typeof json.title !== "string" || typeof json.body !== "string") return undefined;
  return { stale: json.stale, title: json.title, body: json.body };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const roadmapPath = new URL("../ROADMAP.md", import.meta.url);
  if (options.command === "publish") {
    const issue = options.issueFile ? readIssueFile(options.issueFile) : undefined;
    if (!issue) {
      process.stderr.write("roadmap: publish needs --issue-file with the output of check\n");
      process.exit(2);
    }
    return publish(options.repo, issue);
  }
  const roadmap = readFileSync(roadmapPath, "utf8");
  const issues = await openIssues(options.repo);
  if (options.command === "write") {
    const { text, found } = replaceOpenWork(roadmap, renderOpenWork(options.repo, issues));
    if (!found) {
      process.stderr.write(`roadmap: ROADMAP.md has no ${START_MARKER} ... ${END_MARKER} block\n`);
      process.exit(2);
    }
    writeFileSync(roadmapPath, text);
    return void process.stdout.write(text === roadmap ? "roadmap: already up to date\n" : "roadmap: ROADMAP.md updated\n");
  }
  if (options.command === "check") {
    const since = await lastRoadmapChange(options.repo);
    const issue = staleIssueText({
      repo: options.repo,
      roadmap,
      issues,
      lastRoadmapChange: since,
      mergedSince: await mergedSince(options.repo, since),
      ...(options.runUrl ? { runUrl: options.runUrl } : {}),
    });
    if (options.issueFile) writeFileSync(options.issueFile, JSON.stringify(issue));
    process.stdout.write(issue.stale ? `roadmap: out of date\n\n${issue.body}\n` : "roadmap: up to date\n");
    return;
  }
  process.stderr.write(`roadmap: unknown command "${options.command}" (write, check or publish)\n`);
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
