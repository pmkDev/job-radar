import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = read(".github/workflows/evals.yml");

/** The lines of a top-level block (`on:`, `permissions:` ...) of the workflow file, without the block's own key. */
function block(text: string, key: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line === `${key}:`);
  if (start === -1) return [];
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== "" && !line.startsWith(" ")) break;
    body.push(line);
  }
  return body;
}

describe("the evals workflow", () => {
  it("runs on a schedule, on demand and on a path-filtered pull request, and never on pull_request_target", () => {
    const on = block(workflow, "on").join("\n");
    expect(on).toMatch(/^ {2}schedule:/m);
    expect(on).toMatch(/^ {2}workflow_dispatch:/m);
    expect(on).toMatch(/^ {2}pull_request:\n {4}paths:/m);
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).not.toMatch(/^ {2}push:/m);
  });

  it("skips pull requests from forks", () => {
    expect(workflow).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(workflow).toMatch(/if: github\.event_name != 'pull_request' \|\|/);
  });

  it("holds the least permissions: read contents, write pull request comments", () => {
    const permissions = [...workflow.matchAll(/^ +permissions:\n((?: {6,}\S.*\n)+)/gm)].map((match) => match[1]?.trim().split("\n").map((line) => line.trim()));
    expect(permissions).toEqual([["contents: read", "pull-requests: write"]]);
    expect(workflow).not.toMatch(/write-all|id-token|actions: write|contents: write/);
  });

  it("reads the secret only in one step and only through the secrets context", () => {
    const uses = workflow.match(/secrets\.[A-Z_]+/g) ?? [];
    expect(uses).toEqual(["secrets.JOB_RADAR_ANTHROPIC_API_KEY"]);
    const stepWithSecret = workflow.split("\n      - ").filter((step) => step.includes("secrets."));
    expect(stepWithSecret).toHaveLength(1);
    expect(stepWithSecret[0]).toContain("name: Run the eval");
    expect(workflow).not.toMatch(/JOB_RADAR_\w*_API_KEY[:=] *["']?[A-Za-z0-9]/);
  });

  it("pins every action by commit and sets a cost ceiling and a timeout", () => {
    const actions = [...workflow.matchAll(/^\s*- uses: (\S+)/gm)].map((match) => match[1]);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(workflow).toMatch(/--cost-ceiling "\$EVAL_COST_CEILING_USD"/);
    expect(workflow).toMatch(/EVAL_COST_CEILING_USD: "\d+(\.\d+)?"/);
    expect(workflow).toMatch(/timeout-minutes: \d+/);
  });

  it("updates one comment instead of adding another on a rerun", () => {
    expect(workflow).toContain("<!-- job-radar-evals -->");
    expect(workflow).toContain("-X PATCH");
    expect(workflow).toContain("-X POST");
  });

  it("is not a required check: the required checks stay ci, gitleaks and review", () => {
    const claude = read("CLAUDE.md");
    expect(claude).toContain("required checks: `ci`, `gitleaks`, and `review`");
    expect(claude).not.toMatch(/required checks[^\n]*evals/);
    expect(workflow).toMatch(/^name: evals$/m);
    const requiredJobNames = ["ci", "gitleaks", "review"];
    const jobNames = [...workflow.matchAll(/^ {4}name: (\S+)$/gm)].map((match) => match[1]);
    for (const name of jobNames) expect(requiredJobNames).not.toContain(name);
  });
});
