import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runDriftCheck } from "../src/drift-check.js";
import { DRIFT_ISSUE_MARKER, DRIFT_ISSUE_TITLE } from "../src/drift-issue.js";
import { runEval } from "../src/eval.js";

const RUN_URL = "https://github.com/example-org/example-repo/actions/runs/1234567890";
const SECRET_SHAPES = [/sk-[A-Za-z0-9_-]{8,}/, /AIza[0-9A-Za-z_-]{16,}/, /gh[pousr]_[A-Za-z0-9]{16,}/, /Bearer\s+\S{12,}/i, /api[_-]?key\s*[:=]/i, /token\s*[:=]/i];

let folder: string;
let cleanRecord: string;
let deviatingRecord: string;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "job-radar-drift-"));
  const recordDirectory = join(folder, "runs");
  const exit = await runEval(["--stage", "bm25"], { stdout: () => undefined, stderr: () => undefined, recordDirectory, now: () => new Date("2026-12-14T05:17:00.000Z") });
  expect(exit).toBe(0);
  const [name] = readdirSync(recordDirectory);
  cleanRecord = join(recordDirectory, name ?? "");
  const record = JSON.parse(readFileSync(cleanRecord, "utf8")) as { variants: { metrics: { precision: number } }[]; stageModels: unknown[]; models: string[]; promptVersion: string | null };
  record.variants[0]!.metrics.precision -= 0.2;
  record.stageModels = [{ stage: "reranking", kind: "real", provider: "example-provider", model: "example-model-2026-01", transport: "api" }];
  record.promptVersion = "rerank-v9";
  deviatingRecord = join(folder, "deviating.json");
  writeFileSync(deviatingRecord, JSON.stringify(record));
});

function run(args: string[], extra: { env?: Record<string, string>; fetchFn?: typeof fetch } = {}): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  return runDriftCheck(args, { stdout: (text) => (out += text), stderr: (text) => (err += text), ...extra }).then((code) => ({ code, out, err }));
}

describe("drift-check compare", () => {
  it("finds no deviation in a run that matches the baseline and writes no issue", async () => {
    const issueFile = join(folder, "clean-issue.json");
    const result = await run(["compare", "--record", cleanRecord, "--run-url", RUN_URL, "--issue-file", issueFile]);
    expect(result).toMatchObject({ code: 0, out: "no deviation\n" });
    expect(() => readFileSync(issueFile)).toThrow();
  });

  it("exits with 1 on a deviation and writes an issue that names metric, values, run link and models", async () => {
    const issueFile = join(folder, "deviating-issue.json");
    const result = await run(["compare", "--record", deviatingRecord, "--run-url", RUN_URL, "--issue-file", issueFile]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/deviation: .*: precision worsened by 0\.2000/);
    const issue = JSON.parse(readFileSync(issueFile, "utf8")) as { title: string; body: string };
    expect(issue.title).toBe(DRIFT_ISSUE_TITLE);
    expect(issue.body.startsWith(DRIFT_ISSUE_MARKER)).toBe(true);
    expect(issue.body).toContain("| backend-platform | precision | 0.7000 | 0.5000 | -0.2000 | 0.02 | worse |");
    expect(issue.body).toContain(`Run: ${RUN_URL}`);
    expect(issue.body).toContain("reranking: example-provider / example-model-2026-01 (real)");
    expect(issue.body).toContain("reranking prompt version: rerank-v9");
    for (const shape of SECRET_SHAPES) expect(issue.body).not.toMatch(shape);
  });

  it("names a run through Claude Code in the issue and still reads a record written before the transport was recorded", async () => {
    const record = JSON.parse(readFileSync(deviatingRecord, "utf8")) as { stageModels: Record<string, unknown>[] };
    record.stageModels = [{ stage: "reranking", kind: "real", provider: "anthropic", model: "example-model-2026-01", transport: "claude-code" }];
    const viaClaudeCode = join(folder, "via-claude-code.json");
    writeFileSync(viaClaudeCode, JSON.stringify(record));
    const issueFile = join(folder, "via-claude-code-issue.json");
    expect((await run(["compare", "--record", viaClaudeCode, "--run-url", RUN_URL, "--issue-file", issueFile])).code).toBe(1);
    expect((JSON.parse(readFileSync(issueFile, "utf8")) as { body: string }).body).toContain("reranking: anthropic / example-model-2026-01 (real, through Claude Code)");

    delete record.stageModels[0]!["transport"];
    const older = join(folder, "older.json");
    writeFileSync(older, JSON.stringify(record));
    expect((await run(["compare", "--record", older, "--run-url", RUN_URL, "--issue-file", join(folder, "older-issue.json")])).code).toBe(1);

    record.stageModels[0]!["transport"] = "carrier-pigeon";
    const unknown = join(folder, "unknown-transport.json");
    writeFileSync(unknown, JSON.stringify(record));
    const refused = await run(["compare", "--record", unknown, "--run-url", RUN_URL]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("transport");
  });

  it("says so and exits with 0 when the stage has no baseline", async () => {
    const result = await run(["compare", "--record", cleanRecord, "--baseline", join(folder, "missing.json"), "--run-url", RUN_URL]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("nothing to compare");
  });

  it("refuses a run link that is no https URL instead of writing an issue", async () => {
    const result = await run(["compare", "--record", deviatingRecord, "--run-url", "javascript:alert(1)", "--issue-file", join(folder, "x.json")]);
    expect(result.code).toBe(2);
    expect(result.err).toContain("https URL");
  });

  it("refuses an issue text that holds something shaped like a key", async () => {
    const leaky = JSON.parse(readFileSync(deviatingRecord, "utf8")) as { stageModels: { model: string }[] };
    leaky.stageModels[0]!.model = "sk-aaaaaaaaaaaaaaaa";
    const file = join(folder, "leaky.json");
    writeFileSync(file, JSON.stringify(leaky));
    const result = await run(["compare", "--record", file, "--run-url", RUN_URL, "--issue-file", join(folder, "leaky-issue.json")]);
    expect(result.code).toBe(2);
    expect(result.err).toContain("shaped like a key or token");
  });

  it("refuses a record that is no run record", async () => {
    const file = join(folder, "broken.json");
    writeFileSync(file, '{"date":"2026-12-14T05:17:00.000Z"}');
    const result = await run(["compare", "--record", file, "--run-url", RUN_URL]);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/Invalid run record: stage/);
  });
});

describe("drift-check publish", () => {
  let issueFile: string;
  beforeAll(async () => {
    issueFile = join(folder, "publish-issue.json");
    await run(["compare", "--record", deviatingRecord, "--run-url", RUN_URL, "--issue-file", issueFile]);
  });

  it("prints the issue and calls nothing in a dry run, without a token", async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = () => {
      calls.push("called");
      throw new Error("no call expected");
    };
    const result = await run(["publish", "--issue-file", issueFile, "--repo", "example-org/example-repo", "--dry-run"], { env: {}, fetchFn });
    expect(result.code).toBe(0);
    expect(result.out).toContain("Dry run: would open or update the drift issue in example-org/example-repo");
    expect(result.out).toContain("precision");
    expect(calls).toEqual([]);
  });

  /** A scripted GitHub: the open issues it holds and a log of the requests it got. */
  function scriptedGitHub(open: { number: number; body: string; pull_request?: object }[]): { fetchFn: typeof fetch; requests: { method: string; path: string; body: unknown; authorization: string | null }[] } {
    const requests: { method: string; path: string; body: unknown; authorization: string | null }[] = [];
    const fetchFn: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      requests.push({ method, path: `${url.pathname}${url.search}`, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined, authorization: headers.get("authorization") });
      if (method === "GET") return Promise.resolve(Response.json(open));
      return Promise.resolve(Response.json({ number: method === "POST" ? 77 : 12 }));
    };
    return { fetchFn, requests };
  }

  it("opens an issue when no drift issue is open", async () => {
    const { fetchFn, requests } = scriptedGitHub([{ number: 5, body: "an unrelated issue" }, { number: 6, body: `${DRIFT_ISSUE_MARKER}\nlooks like drift`, pull_request: {} }]);
    const result = await run(["publish", "--issue-file", issueFile, "--repo", "example-org/example-repo"], { env: { GH_TOKEN: "placeholder-token-value" }, fetchFn });
    expect(result).toMatchObject({ code: 0, out: "Opened the drift issue #77.\n" });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual(["GET /repos/example-org/example-repo/issues?state=open&per_page=100&page=1", "POST /repos/example-org/example-repo/issues"]);
    expect(requests.every((request) => request.authorization === "Bearer placeholder-token-value")).toBe(true);
    expect(result.out + result.err).not.toContain("placeholder-token-value");
  });

  it("updates the open drift issue instead of opening another", async () => {
    const { fetchFn, requests } = scriptedGitHub([{ number: 12, body: `${DRIFT_ISSUE_MARKER}\nolder text` }]);
    const result = await run(["publish", "--issue-file", issueFile, "--repo", "example-org/example-repo"], { env: { GH_TOKEN: "placeholder-token-value" }, fetchFn });
    expect(result.out).toBe("Updated the drift issue #12.\n");
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual(["GET /repos/example-org/example-repo/issues?state=open&per_page=100&page=1", "PATCH /repos/example-org/example-repo/issues/12"]);
  });

  it("needs the token, and a failed call prints the status only", async () => {
    expect((await run(["publish", "--issue-file", issueFile, "--repo", "example-org/example-repo"], { env: {} })).err).toContain("GH_TOKEN");
    const failing: typeof fetch = () => Promise.resolve(new Response("echo placeholder-token-value", { status: 403 }));
    const result = await run(["publish", "--issue-file", issueFile, "--repo", "example-org/example-repo"], { env: { GH_TOKEN: "placeholder-token-value" }, fetchFn: failing });
    expect(result.code).toBe(1);
    expect(result.err).toContain("GitHub answered 403");
    expect(result.err).not.toContain("placeholder-token-value");
  });
});
