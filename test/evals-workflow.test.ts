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

  it("holds the least permissions: the eval job reads contents and writes pull request comments, the drift job alone writes issues", () => {
    const permissions = [...workflow.matchAll(/^ +permissions:\n((?: {6,}\S.*\n)+)/gm)].map((match) => match[1]?.trim().split("\n").map((line) => line.trim()));
    expect(permissions).toEqual([
      ["contents: read", "pull-requests: write"],
      ["contents: read", "issues: write"],
    ]);
    expect(workflow).not.toMatch(/write-all|id-token|actions: write|contents: write/);
    expect(workflow).not.toMatch(/^permissions:/m);
  });

  it("reads the values of the secrets only in the step that runs the evals, and only through the secrets context", () => {
    const steps = workflow.split("\n      - ");
    const valueUses = workflow.match(/\$\{\{ secrets\.[A-Z_]+ \}\}/g) ?? [];
    expect(valueUses).toEqual(["${{ secrets.JOB_RADAR_ANTHROPIC_API_KEY }}", "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}"]);
    const stepsWithValues = steps.filter((step) => /\$\{\{ secrets\.[A-Z_]+ \}\}/.test(step));
    expect(stepsWithValues).toHaveLength(1);
    expect(stepsWithValues[0]).toContain("name: Run the eval");
    // Any other step may only learn whether a secret is set.
    const otherUses = steps.filter((step) => !step.includes("name: Run the eval")).flatMap((step) => step.match(/\$\{\{[^}]*secrets\.[^}]*\}\}/g) ?? []);
    for (const use of otherUses) expect(use).toMatch(/^\$\{\{ secrets\.[A-Z_]+ != '' \}\}$/);
    expect(workflow).not.toMatch(/JOB_RADAR_\w*_API_KEY[:=] *["']?[A-Za-z0-9]/);
    expect(workflow).not.toMatch(/CLAUDE_CODE_OAUTH_TOKEN[:=] *["']?[A-Za-z0-9]/);
  });

  it("installs a pinned Claude Code only when the API key is missing and the OAuth token is set, in a step without secret values", () => {
    const install = workflow.split("\n      - ").find((step) => step.includes("name: Install Claude Code"));
    expect(install).toBeDefined();
    expect(install).toContain("HAS_API_KEY: ${{ secrets.JOB_RADAR_ANTHROPIC_API_KEY != '' }}");
    expect(install).toContain("HAS_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN != '' }}");
    expect(install).toContain('if [ "$HAS_API_KEY" != "true" ] && [ "$HAS_OAUTH_TOKEN" = "true" ]; then');
    expect(install).toMatch(/CLAUDE_CODE_VERSION: \d+\.\d+\.\d+\n/);
    expect(install).toContain('npm install --global "@anthropic-ai/claude-code@$CLAUDE_CODE_VERSION"');
    expect(workflow.indexOf("name: Install Claude Code")).toBeLessThan(workflow.indexOf("name: Run the eval"));
  });

  it("pins every action by commit and sets a cost ceiling and a timeout", () => {
    const actions = [...workflow.matchAll(/^\s*- uses: (\S+)/gm)].map((match) => match[1]);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(workflow).toMatch(/--cost-ceiling "\$EVAL_COST_CEILING_USD"/);
    expect(workflow).toMatch(/EVAL_COST_CEILING_USD: "\d+(\.\d+)?"/);
    expect(workflow).toMatch(/timeout-minutes: \d+/);
  });

  it("also runs the explanation and the mail classification evals, with a real model only when the key or the OAuth token is set and a ceiling for each", () => {
    expect(workflow).toMatch(/npm run eval -- --task explanation "\$\{real_explanation\[@\]\}" --no-record/);
    expect(workflow).toMatch(/npm run eval -- --task mail-classification "\$\{real_mail\[@\]\}" --no-record/);
    expect(workflow).toContain('if [ -n "$JOB_RADAR_ANTHROPIC_API_KEY" ] || [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ]; then');
    expect(workflow).toMatch(/--provider anthropic --model "\$EVAL_EXPLANATION_MODEL" --cost-ceiling "\$EVAL_EXPLANATION_COST_CEILING_USD"/);
    expect(workflow).toMatch(/--provider anthropic --model "\$EVAL_MAIL_MODEL" --cost-ceiling "\$EVAL_MAIL_COST_CEILING_USD"/);
    const ceilings = [...workflow.matchAll(/EVAL_(?:EXPLANATION_|MAIL_)?COST_CEILING_USD: "(\d+(?:\.\d+)?)"/g)].map((match) => Number(match[1]));
    expect(ceilings).toHaveLength(3);
    expect(ceilings.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(1);
    expect(workflow).toMatch(/EVAL_EXPLANATION_MODEL: claude-[a-z0-9-]+/);
    expect(workflow).toMatch(/EVAL_MAIL_MODEL: claude-[a-z0-9-]+/);
  });

  it("starts for a change of the explanation prompt, schema or support check and of the mail classification", () => {
    const paths = block(workflow, "on").join("\n");
    for (const path of ["packages/core/src/prompts/**", "packages/core/src/explain.ts", "packages/core/src/explanation-judge.ts", "packages/core/src/explanation-similarity.ts", "packages/core/src/find-quote.ts", "packages/core/src/skill-synonyms.ts", "packages/core/src/mail-classification.ts", "packages/core/src/mail-redaction.ts", "packages/core/src/mail-match.ts"]) expect(paths).toContain(`"${path}"`);
    for (const path of ["explain.ts", "mail-classification.ts", "mail-redaction.ts", "mail-match.ts", "explanation-judge.ts", "explanation-similarity.ts", "find-quote.ts", "skill-synonyms.ts"]) expect(read(`packages/core/src/${path}`)).toBeTruthy();
  });

  it("updates one comment instead of adding another on a rerun", () => {
    expect(workflow).toContain("<!-- job-radar-evals -->");
    expect(workflow).toContain("-X PATCH");
    expect(workflow).toContain("-X POST");
  });

  it("opens the drift issue from a separate job that runs on the schedule only, after a drift, and holds no secret", () => {
    const drift = workflow.slice(workflow.indexOf("\n  drift-issue:"));
    expect(drift).toMatch(/needs: evals/);
    expect(drift).toContain("github.event_name == 'schedule'");
    expect(drift).toContain("needs.evals.outputs.drift == 'true'");
    expect(drift).not.toMatch(/secrets\./);
    expect(drift).not.toContain("npm run eval");
    expect(drift).not.toContain("claude-code");
    expect(drift).toContain("GH_TOKEN: ${{ github.token }}");
    // The eval job never holds the permission to write issues.
    expect(workflow.slice(0, workflow.indexOf("\n  drift-issue:"))).not.toContain("issues: write");
  });

  it("compares the matching run with the baseline in the eval job, fails the run on drift and keeps the record the comparison needs", () => {
    expect(workflow).toContain("id: compare");
    expect(workflow).toContain("npm run --silent drift -- compare");
    expect(workflow).toMatch(/Fail the run on drift[\s\S]*steps\.compare\.outputs\.drift == 'true'[\s\S]*exit 1/);
    // The matching run keeps its record; the explanation and mail runs keep --no-record, so the newest record is the matching one.
    expect(workflow).toMatch(/npm run eval -- --stage reranked --cost-ceiling "\$EVAL_COST_CEILING_USD" > eval-report\.txt/);
    expect(workflow).not.toMatch(/--stage reranked[^\n]*--no-record/);
    expect(workflow.indexOf("name: Run the eval")).toBeLessThan(workflow.indexOf("name: Compare with the baseline"));
    expect(workflow.indexOf("name: Compare with the baseline")).toBeLessThan(workflow.indexOf("name: Report"));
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
