// Decides whether a `synchronize` push may reuse the review result of the previous head instead
// of running Claude again. Reuse only when the PR's own change is the same as the one reviewed
// (typically a push that only merged the base branch). Anything unclear means: review. See REVIEW.md.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export type Verdict = "APPROVE" | "REWORK";

/**
 * Names of the review workflow steps that record a verdict a later push may reuse. Exactly one
 * of them runs, and only when the gate judged a readable, consistent verdict (or reused one).
 * Must match `.github/workflows/review.yml`.
 */
export const REUSABLE_VERDICT_STEP: Record<Verdict, string> = {
  APPROVE: "Reusable verdict: APPROVE",
  REWORK: "Reusable verdict: REWORK",
};

/** The review job's name in `.github/workflows/review.yml`. */
const REVIEW_JOB = "review";

/**
 * What decides how a PR is reviewed: the workflow, the gate and this script, the policy and the
 * rules files at any depth. If the base branch changed one of them since the earlier review, the
 * verdict may differ.
 */
const REVIEW_SETUP =
  /^(\.github\/workflows\/review\.yml$|scripts\/review\/|REVIEW\.md$)|(^|\/)(CODING_STANDARDS|CLAUDE|AGENTS)\.md$/;

/**
 * A PR touching any of these is always reviewed: besides the review setup, an earlier run on a
 * PR that changes workflows may have used the PR's own copy of them.
 */
const PR_SETUP = (path: string): boolean => path.startsWith(".github/") || REVIEW_SETUP.test(path);

export interface ReuseEvent {
  /** The pull_request event action (`opened`, `synchronize`, ...). */
  action: string;
  /** `github.run_attempt`: above 1 when someone re-ran the review by hand. */
  runAttempt: number;
  prNumber: number;
  /** The base branch tip the PR is compared to. */
  baseSha: string;
  headSha: string;
  /** The PR head before this push (`github.event.before`); undefined if unknown. */
  previousHeadSha: string | undefined;
}

/** Reads the review workflow's past runs from the GitHub REST API (raw, unchecked JSON). */
export interface ReviewHistory {
  /** `GET /actions/workflows/review.yml/runs?head_sha=<sha>&event=pull_request` */
  runsFor(headSha: string): Promise<unknown>;
  /** `GET /actions/runs/<id>/jobs` */
  jobsOf(runId: number): Promise<unknown>;
}

/** Git access to the checked-out repository. Each method returns undefined when git cannot answer. */
export interface Repository {
  mergeBase(a: string, b: string): string | undefined;
  /** `git diff` from `from` to `to`, including binary content. */
  diff(from: string, to: string): string | undefined;
  changedPaths(from: string, to: string): string[] | undefined;
}

export type ReuseDecision =
  | { reuse: false; reason: string }
  | { reuse: true; verdict: Verdict; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/**
 * The PR's own change, independent of where it sits in the file: header `index` lines (blob ids,
 * which change when the base branch touches the same file elsewhere) and hunk line numbers are
 * dropped. Every added, removed and context line stays.
 */
export function ownChange(diff: string): string {
  return diff
    .split("\n")
    .filter((line) => !line.startsWith("index "))
    .map((line) => line.replace(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/, "@@ @@"))
    .join("\n");
}

type EarlierResult = { ok: true; verdict: Verdict; url: string } | { ok: false; reason: string };

/** The verdict recorded by the most recent review run of `head` for this PR, if it is usable. */
async function findEarlierResult(
  history: ReviewHistory,
  head: string,
  prNumber: number,
): Promise<EarlierResult> {
  const runsResponse = await history.runsFor(head);
  const runs = records(isRecord(runsResponse) ? runsResponse["workflow_runs"] : undefined)
    .filter(
      (run) =>
        run["head_sha"] === head &&
        run["event"] === "pull_request" &&
        records(run["pull_requests"]).some((pr) => pr["number"] === prNumber),
    )
    .sort((a, b) => Number(b["id"]) - Number(a["id"]));
  const run = runs[0];
  if (!run || typeof run["id"] !== "number") {
    return { ok: false, reason: "no review run found for the previous head" };
  }
  const url = typeof run["html_url"] === "string" ? run["html_url"] : `run ${run["id"]}`;
  if (run["status"] !== "completed" || (run["conclusion"] !== "success" && run["conclusion"] !== "failure")) {
    return { ok: false, reason: `the last review run of the previous head did not finish (${url})` };
  }

  const jobsResponse = await history.jobsOf(run["id"]);
  const job = records(isRecord(jobsResponse) ? jobsResponse["jobs"] : undefined).find(
    (j) => j["name"] === REVIEW_JOB,
  );
  if (!job) return { ok: false, reason: `the review job is missing in ${url}` };
  const ran = (verdict: Verdict): boolean =>
    records(job["steps"]).some(
      (step) => step["name"] === REUSABLE_VERDICT_STEP[verdict] && step["conclusion"] === "success",
    );
  const approve = ran("APPROVE");
  const rework = ran("REWORK");
  if (approve === rework) {
    return { ok: false, reason: `the previous head has no reusable verdict (${url})` };
  }
  const verdict: Verdict = approve ? "APPROVE" : "REWORK";
  const expected = verdict === "APPROVE" ? "success" : "failure";
  if (job["conclusion"] !== expected) {
    return { ok: false, reason: `the recorded verdict does not match the job result (${url})` };
  }
  return { ok: true, verdict, url };
}

export async function decideReuse(
  event: ReuseEvent,
  history: ReviewHistory,
  repo: Repository,
): Promise<ReuseDecision> {
  const review = (reason: string): ReuseDecision => ({ reuse: false, reason });
  if (event.action !== "synchronize") return review(`${event.action} always runs the review`);
  if (event.runAttempt !== 1) return review("a re-run always runs the review");
  const previous = event.previousHeadSha;
  if (!previous) return review("the previous head is unknown");

  const currentBase = repo.mergeBase(event.headSha, event.baseSha);
  const previousBase = repo.mergeBase(previous, event.baseSha);
  if (!currentBase || !previousBase) return review("the merge base could not be determined");

  const paths = repo.changedPaths(currentBase, event.headSha);
  if (!paths) return review("the changed files could not be listed");
  const setup = paths.find(PR_SETUP);
  if (setup) return review(`the PR changes the review setup or workflows (${setup})`);

  const current = repo.diff(currentBase, event.headSha);
  const before = repo.diff(previousBase, previous);
  if (!current || !before) return review("the PR's own change is empty or could not be computed");
  if (ownChange(current) !== ownChange(before)) {
    return review("the PR's own change differs from the previous head");
  }

  const basePaths = repo.changedPaths(previousBase, currentBase);
  if (!basePaths) return review("the base branch changes could not be listed");
  const baseSetup = basePaths.find((path) => REVIEW_SETUP.test(path));
  if (baseSetup) return review(`the review setup changed on the base branch (${baseSetup})`);

  const earlier = await findEarlierResult(history, previous, event.prNumber);
  if (!earlier.ok) return review(earlier.reason);
  return {
    reuse: true,
    verdict: earlier.verdict,
    reason:
      `the PR's own change is the same as at ${previous.slice(0, 7)}; ` +
      `reusing its ${earlier.verdict} from ${earlier.url}`,
  };
}

export function gitRepository(cwd: string): Repository {
  const git = (args: string[]): string | undefined => {
    try {
      return execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return undefined;
    }
  };
  const commit = (sha: string): boolean => {
    if (git(["cat-file", "-e", `${sha}^{commit}`]) !== undefined) return true;
    // After a force push the previous head may not be in the clone; fetch it by id.
    git(["fetch", "--quiet", "--no-tags", "origin", sha]);
    return git(["cat-file", "-e", `${sha}^{commit}`]) !== undefined;
  };
  return {
    mergeBase: (a, b) => (commit(a) && commit(b) ? git(["merge-base", a, b])?.trim() || undefined : undefined),
    diff: (from, to) =>
      git(["diff", "--binary", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", from, to]),
    changedPaths: (from, to) =>
      git(["diff", "--name-only", "--no-renames", "-z", from, to])
        ?.split("\0")
        .filter((path) => path.length > 0),
  };
}

function githubHistory(apiUrl: string, repository: string, token: string): ReviewHistory {
  const get = async (path: string): Promise<unknown> => {
    const response = await fetch(`${apiUrl}/repos/${repository}${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GitHub API ${path}: HTTP ${response.status}`);
    return response.json();
  };
  return {
    runsFor: (sha) =>
      get(`/actions/workflows/review.yml/runs?event=pull_request&head_sha=${encodeURIComponent(sha)}&per_page=100`),
    jobsOf: (runId) => get(`/actions/runs/${runId}/jobs?filter=latest&per_page=100`),
  };
}

// CLI used by the review workflow:
//   EVENT_ACTION PR_NUMBER BASE_SHA HEAD_SHA BEFORE_SHA GITHUB_TOKEN node reuse.ts
// (GITHUB_RUN_ATTEMPT, GITHUB_REPOSITORY and GITHUB_API_URL come from the runner.)
// Writes `reuse=true|false` (and `verdict` when reusing) to $GITHUB_OUTPUT. Never fails the
// step: any error means `reuse=false`, so the review runs.
async function main(): Promise<void> {
  const env = process.env;
  let decision: ReuseDecision;
  try {
    const token = env["GITHUB_TOKEN"];
    const repository = env["GITHUB_REPOSITORY"];
    if (!token || !repository) throw new Error("GITHUB_TOKEN or GITHUB_REPOSITORY is missing");
    decision = await decideReuse(
      {
        action: env["EVENT_ACTION"] ?? "",
        runAttempt: Number(env["GITHUB_RUN_ATTEMPT"]),
        prNumber: Number(env["PR_NUMBER"]),
        baseSha: env["BASE_SHA"] ?? "",
        headSha: env["HEAD_SHA"] ?? "",
        previousHeadSha: env["BEFORE_SHA"] || undefined,
      },
      githubHistory(env["GITHUB_API_URL"] ?? "https://api.github.com", repository, token),
      gitRepository(process.cwd()),
    );
  } catch (error) {
    decision = { reuse: false, reason: `reuse check failed (${String(error)})` };
  }
  const lines = [`reuse=${decision.reuse}`];
  if (decision.reuse) lines.push(`verdict=${decision.verdict}`);
  const output = env["GITHUB_OUTPUT"];
  if (output) appendFileSync(output, lines.join("\n") + "\n");
  if (!decision.reuse) {
    console.log(`review reuse: no, ${decision.reason}`);
    return;
  }
  // The note shows on the check as an annotation and in the job summary.
  console.log(`::notice title=review reused::${decision.verdict} without a new review: ${decision.reason}`);
  const summary = env["GITHUB_STEP_SUMMARY"];
  if (summary) {
    appendFileSync(
      summary,
      `### Review\n\n**Verdict: ${decision.verdict}** (reused, no new review ran): ${decision.reason}.\n`,
    );
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  await main();
}
