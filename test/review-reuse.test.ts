import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ReviewHistory,
  REUSABLE_VERDICT_STEP,
  decideReuse,
  gitRepository,
} from "../scripts/review/reuse.js";

const PR = 7;

let dir: string;

function git(...args: string[]): string {
  return execFileSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  }).trim();
}

function write(path: string, content: string): void {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function commit(files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) write(path, content);
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

function lines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, i) => `${prefix} line ${i + 1}`).join("\n") + "\n";
}

/** The run history GitHub would report for `head`: one completed review run with a verdict. */
function historyWith(
  head: string,
  verdict: "APPROVE" | "REWORK",
  overrides: { run?: Record<string, unknown>; job?: Record<string, unknown> } = {},
): ReviewHistory {
  const run = {
    id: 101,
    html_url: "https://github.com/owner/repo/actions/runs/101",
    head_sha: head,
    event: "pull_request",
    status: "completed",
    conclusion: verdict === "APPROVE" ? "success" : "failure",
    pull_requests: [{ number: PR }],
    ...overrides.run,
  };
  const job = {
    name: "review",
    status: "completed",
    conclusion: verdict === "APPROVE" ? "success" : "failure",
    steps: [
      { name: "Gate", conclusion: verdict === "APPROVE" ? "success" : "failure" },
      { name: REUSABLE_VERDICT_STEP.APPROVE, conclusion: verdict === "APPROVE" ? "success" : "skipped" },
      { name: REUSABLE_VERDICT_STEP.REWORK, conclusion: verdict === "REWORK" ? "success" : "skipped" },
    ],
    ...overrides.job,
  };
  return {
    runsFor: async (sha) => ({ workflow_runs: sha === head ? [run] : [] }),
    jobsOf: async (runId) => ({ jobs: runId === run.id ? [job] : [] }),
  };
}

const noHistory: ReviewHistory = {
  runsFor: async () => ({ workflow_runs: [] }),
  jobsOf: async () => ({ jobs: [] }),
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "review-reuse-"));
  git("init", "-q", "-b", "main");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("decideReuse", () => {
  it.each(["opened", "reopened", "ready_for_review"])("always reviews on %s", async (action) => {
    const base = commit({ "src/a.ts": lines("a", 20) }, "base");
    git("checkout", "-q", "-b", "feature");
    const head = commit({ "src/b.ts": "export const b = 1;\n" }, "feature");

    const decision = await decideReuse(
      { action, runAttempt: 1, prNumber: PR, baseSha: base, headSha: head, previousHeadSha: undefined },
      historyWith(head, "APPROVE"),
      gitRepository(dir),
    );

    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(new RegExp(`${action} always runs the review`));
  });

  /**
   * main: src/a.ts (40 lines) -> PR branch edits line 30 of src/a.ts and adds src/b.ts (previous
   * head) -> main moves on with `mainChange` -> the PR branch merges main, optionally with
   * `prChange` on top (new head).
   */
  function pushAfterBaseMerge(
    mainChange: Record<string, string>,
    prChange: Record<string, string> = {},
  ): { base: string; previous: string; head: string } {
    commit({ "src/a.ts": lines("a", 40) }, "base");
    git("checkout", "-q", "-b", "feature");
    const previous = commit(
      { "src/a.ts": lines("a", 40).replace("a line 30\n", "a line 30 changed\n"), "src/b.ts": "b\n" },
      "feature",
    );
    git("checkout", "-q", "main");
    const base = commit(mainChange, "main moves on");
    git("checkout", "-q", "feature");
    git("merge", "-q", "--no-edit", "main");
    if (Object.keys(prChange).length > 0) commit(prChange, "feature again");
    return { base, previous, head: git("rev-parse", "HEAD") };
  }

  async function decide(
    push: { base: string; previous: string; head: string },
    history: ReviewHistory,
    runAttempt = 1,
  ) {
    return decideReuse(
      {
        action: "synchronize",
        runAttempt,
        prNumber: PR,
        baseSha: push.base,
        headSha: push.head,
        previousHeadSha: push.previous,
      },
      history,
      gitRepository(dir),
    );
  }

  it.each(["APPROVE", "REWORK"] as const)(
    "reuses %s when the push only merged the base branch",
    async (verdict) => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });

      const decision = await decide(push, historyWith(push.previous, verdict));

      expect(decision).toMatchObject({ reuse: true, verdict });
      expect(decision.reason).toMatch(/actions\/runs\/101/);
    },
  );

  it("reviews when the PR changes its own diff together with a base merge", async () => {
    const push = pushAfterBaseMerge({ "src/c.ts": "c\n" }, { "src/b.ts": "b changed\n" });

    const decision = await decide(push, historyWith(push.previous, "APPROVE"));

    expect(decision).toEqual({
      reuse: false,
      reason: "the PR's own change differs from the previous head",
    });
  });

  it("reuses when the base branch changed the PR's file away from the PR's lines", async () => {
    // main inserts lines at the top of src/a.ts: the PR's hunk moves, its content does not.
    const push = pushAfterBaseMerge({ "src/a.ts": "header 1\nheader 2\n" + lines("a", 40) });

    const decision = await decide(push, historyWith(push.previous, "APPROVE"));

    expect(decision).toMatchObject({ reuse: true, verdict: "APPROVE" });
  });

  it("reviews when the base branch changed lines next to the PR's lines", async () => {
    const push = pushAfterBaseMerge({
      "src/a.ts": lines("a", 40).replace("a line 28\n", "a line 28 from main\n"),
    });

    const decision = await decide(push, historyWith(push.previous, "APPROVE"));

    expect(decision.reason).toBe("the PR's own change differs from the previous head");
  });

  it("reviews when only the content of a binary file in the PR changed", async () => {
    commit({ "src/a.ts": lines("a", 5) }, "base");
    git("checkout", "-q", "-b", "feature");
    const previous = commit({ "assets/logo.bin": "\u0000reviewed\u0000" }, "feature");
    git("checkout", "-q", "main");
    const base = commit({ "src/c.ts": "c\n" }, "main moves on");
    git("checkout", "-q", "feature");
    git("merge", "-q", "--no-edit", "main");
    const head = commit({ "assets/logo.bin": "\u0000swapped\u0000" }, "swap binary");

    const decision = await decide({ base, previous, head }, historyWith(previous, "APPROVE"));

    expect(decision.reason).toBe("the PR's own change differs from the previous head");
  });

  it.each([".github/workflows/ci.yml", "REVIEW.md", "scripts/review/gate.ts", "CLAUDE.md"])(
    "reviews a PR that changes %s",
    async (path) => {
      commit({ "src/a.ts": lines("a", 5) }, "base");
      git("checkout", "-q", "-b", "feature");
      const previous = commit({ [path]: "changed by the PR\n" }, "feature");
      git("checkout", "-q", "main");
      const base = commit({ "src/c.ts": "c\n" }, "main moves on");
      git("checkout", "-q", "feature");
      git("merge", "-q", "--no-edit", "main");
      const head = git("rev-parse", "HEAD");

      const decision = await decide({ base, previous, head }, historyWith(previous, "APPROVE"));

      expect(decision.reason).toBe(`the PR changes the review setup or workflows (${path})`);
    },
  );

  it.each([
    "CODING_STANDARDS.md",
    "packages/core/CLAUDE.md",
    "scripts/review/gate.ts",
    ".github/workflows/review.yml",
  ])("reviews when the base branch changed %s since the earlier review", async (path) => {
    const push = pushAfterBaseMerge({ [path]: "a new rule\n" });

    const decision = await decide(push, historyWith(push.previous, "APPROVE"));

    expect(decision.reason).toBe(`the review setup changed on the base branch (${path})`);
  });

  it("reviews on a manual re-run, so a stale REWORK or an edited spec gets a fresh review", async () => {
    const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });

    const decision = await decide(push, historyWith(push.previous, "REWORK"), 2);

    expect(decision.reason).toBe("a re-run always runs the review");
  });

  it("reviews when the previous head is not a commit git knows", async () => {
    const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
    const unknown = "0123456789abcdef0123456789abcdef01234567";

    const decision = await decide({ ...push, previous: unknown }, historyWith(unknown, "APPROVE"));

    expect(decision.reason).toBe("the merge base could not be determined");
  });

  describe("finding the earlier result", () => {
    it("reviews when the previous head has no review run", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });

      const decision = await decide(push, noHistory);

      expect(decision.reason).toBe("no review run found for the previous head");
    });

    it("reviews when the only run of the previous head belongs to another PR", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const history = historyWith(push.previous, "APPROVE", {
        run: { pull_requests: [{ number: PR + 1 }] },
      });

      const decision = await decide(push, history);

      expect(decision.reason).toBe("no review run found for the previous head");
    });

    it("reviews when the last run of the previous head was cancelled", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const history = historyWith(push.previous, "APPROVE", { run: { conclusion: "cancelled" } });

      const decision = await decide(push, history);

      expect(decision.reason).toMatch(/^the last review run of the previous head did not finish/);
    });

    it("uses only the most recent run of the previous head", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const approved = historyWith(push.previous, "APPROVE");
      const history: ReviewHistory = {
        runsFor: async (sha) => {
          const response = (await approved.runsFor(sha)) as { workflow_runs: object[] };
          const newer = { ...response.workflow_runs[0], id: 102, status: "in_progress", conclusion: null };
          return { workflow_runs: [...response.workflow_runs, newer] };
        },
        jobsOf: approved.jobsOf,
      };

      const decision = await decide(push, history);

      expect(decision.reason).toMatch(/^the last review run of the previous head did not finish/);
    });

    it("reviews when the earlier run recorded no reusable verdict (no or unreadable verdict)", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const history = historyWith(push.previous, "REWORK", {
        job: {
          conclusion: "failure",
          steps: [
            { name: "Gate", conclusion: "failure" },
            { name: REUSABLE_VERDICT_STEP.APPROVE, conclusion: "skipped" },
            { name: REUSABLE_VERDICT_STEP.REWORK, conclusion: "skipped" },
          ],
        },
      });

      const decision = await decide(push, history);

      expect(decision.reason).toMatch(/^the previous head has no reusable verdict/);
    });

    it("reviews when the recorded verdict does not match the job result", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const history = historyWith(push.previous, "APPROVE", { job: { conclusion: "failure" } });

      const decision = await decide(push, history);

      expect(decision.reason).toMatch(/^the recorded verdict does not match the job result/);
    });

    it("reviews when the GitHub API returns something unexpected", async () => {
      const push = pushAfterBaseMerge({ "src/c.ts": "c\n" });
      const history: ReviewHistory = {
        runsFor: async () => ({ message: "Not Found" }),
        jobsOf: async () => [],
      };

      const decision = await decide(push, history);

      expect(decision.reuse).toBe(false);
    });
  });
});
