import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JobRadarError, labelOfScore, type Transport, type TransportRequest } from "@job-radar/core";
import { claudeCodeProvider, nodeSpawnClaude, type ClaudeRun, type SpawnClaude } from "../src/claude-code-provider.js";
import { costCeiling } from "../src/cost-ceiling.js";
import { runEval } from "../src/eval.js";
import type { MailRunRecord } from "../src/mail-record.js";
import type { RunRecord } from "../src/run-record.js";

// Invented credentials: low-entropy and recognisable in outputs, like no real token or key.
const TOKEN = "placeholder-oauth-token";
const KEY = "placeholder-anthropic-key";
const NOW = new Date("2026-12-12T08:30:00.000Z");
const COST_PER_CALL = 0.0125;

interface SpawnCall {
  args: readonly string[];
  input: string;
  env: Readonly<Record<string, string>>;
}

/** A CLI result as Claude Code prints it with --output-format json. */
function cliResult(fields: Record<string, unknown>): ClaudeRun {
  const body = { type: "result", subtype: "success", is_error: false, num_turns: 1, total_cost_usd: COST_PER_CALL, usage: { input_tokens: 900, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 40 }, ...fields };
  return { exitCode: body.is_error ? 1 : 0, stdout: JSON.stringify(body), stderr: "" };
}

/** A fake CLI that records every call and answers with `answer(input)`. */
function fakeClaude(answer: (input: string) => ClaudeRun): { spawn: SpawnClaude; calls: SpawnCall[] } {
  const calls: SpawnCall[] = [];
  const spawn: SpawnClaude = async (args, { input, env }) => {
    calls.push({ args, input, env });
    return answer(input);
  };
  return { spawn, calls };
}

/** Scores every posting of a reranking batch 50: the batch prompt numbers its postings `[1]`, `[2]` ... */
function scoringAnswer(input: string): ClaudeRun {
  const count = (input.match(/^\[\d+\]$/gm) ?? []).length;
  const results = Array.from({ length: count }, (_, index) => ({ posting: index + 1, score: 50, label: labelOfScore(50) }));
  return cliResult({ result: JSON.stringify({ results }) });
}

/** A transport that fails the test if anything reaches the network. */
function noNetwork(): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    throw new JobRadarError("NETWORK", "no network in this test");
  };
  return { transport, requests };
}

async function run(args: string[], io: { env: Record<string, string>; transport: Transport; spawnClaude: SpawnClaude }) {
  const recordDirectory = join(mkdtempSync(join(tmpdir(), "job-radar-eval-claude-code-")), "runs");
  let stdout = "";
  let stderr = "";
  const exitCode = await runEval(args, { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => NOW, ...io });
  const files = (() => {
    try {
      return readdirSync(recordDirectory);
    } catch {
      return [];
    }
  })();
  const read = (name: string): string => readFileSync(join(recordDirectory, name), "utf8");
  const everything = stdout + stderr + files.map(read).join("\n");
  return { exitCode, stdout, stderr, files, read, everything };
}

describe("eval command: Claude through Claude Code with an OAuth token", () => {
  it("reranks through the CLI when only the OAuth token is set, sends nothing to the API, and says the numbers are not comparable", async () => {
    const network = noNetwork();
    const claude = fakeClaude(scoringAnswer);
    const { exitCode, stdout, files, read, everything } = await run(["--stage", "reranked"], {
      env: { JOB_RADAR_EVAL_RERANK_PROVIDER: "anthropic", CLAUDE_CODE_OAUTH_TOKEN: TOKEN, PATH: "/usr/bin" },
      transport: network.transport,
      spawnClaude: claude.spawn,
    });
    expect(exitCode).toBe(0);
    expect(network.requests).toHaveLength(0);
    expect(claude.calls.length).toBeGreaterThan(0);
    for (const call of claude.calls) {
      expect(call.args.slice(0, 5)).toEqual(["-p", "--output-format", "json", "--model", "claude-haiku-5-5"]);
      expect(call.args).toContain("--system-prompt");
      expect(call.args.join(" ")).toContain("--tools  --max-turns 1");
      expect(call.args.join(" ")).not.toContain(TOKEN);
      expect(call.input).not.toContain(TOKEN);
      expect(call.env).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", PATH: "/usr/bin" });
    }
    expect(stdout).toContain("reranking: REAL model claude-haiku-5-5 (anthropic through Claude Code)");
    expect(stdout).toContain("not comparable 1:1 with a run over the API");
    expect(stdout).toContain(`Cost: about ${(claude.calls.length * COST_PER_CALL).toFixed(4)} USD`);
    const record = JSON.parse(read(files.find((name) => name.endsWith(".json")) ?? "")) as RunRecord;
    expect(record.stageModels.find((entry) => entry.stage === "reranking")).toEqual({ stage: "reranking", kind: "real", provider: "anthropic", model: "claude-haiku-5-5", transport: "claude-code" });
    expect(everything).not.toContain(TOKEN);
  });

  it("uses the API key when both are set, and never sends the OAuth token to the API", async () => {
    const requests: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      requests.push(request);
      const prompt = (JSON.parse(request.body ?? "{}") as { messages: { content: { text: string }[] }[] }).messages[0]?.content.at(-1)?.text ?? "";
      const { result } = JSON.parse(scoringAnswer(prompt).stdout) as { result: string };
      const text = JSON.stringify({ content: [{ type: "text", text: result }], stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 40 } });
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const claude = fakeClaude(scoringAnswer);
    const { exitCode, stdout } = await run(["--stage", "reranked"], {
      env: { JOB_RADAR_EVAL_RERANK_PROVIDER: "anthropic", JOB_RADAR_ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
      transport,
      spawnClaude: claude.spawn,
    });
    expect(exitCode).toBe(0);
    expect(claude.calls).toHaveLength(0);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.headers["x-api-key"] === KEY)).toBe(true);
    expect(requests.map((request) => JSON.stringify(request)).join("\n")).not.toContain(TOKEN);
    expect(stdout).toContain("reranking: REAL model claude-haiku-5-5 (anthropic)\n");
    expect(stdout).not.toContain("through Claude Code");
    expect(stdout).not.toContain("not comparable 1:1");
  });

  it("classifies mails through the CLI for --provider anthropic and records transport claude-code", async () => {
    const claude = fakeClaude(() => cliResult({ result: "```json\n" + JSON.stringify({ class: "other", company: null, role: null, confidence: 0.5 }) + "\n```" }));
    const { exitCode, stdout, read, everything } = await run(["--task", "mail-classification", "--provider", "anthropic", "--model", "claude-haiku-5-5"], {
      env: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
      transport: noNetwork().transport,
      spawnClaude: claude.spawn,
    });
    expect(exitCode).toBe(0);
    expect(claude.calls).toHaveLength(24);
    expect(stdout).toContain("transport: claude-code");
    expect(stdout).toContain("answers: 24 valid, 0 repaired, 0 failed");
    expect(stdout).toContain("not comparable 1:1 with a run over the API");
    expect(stdout).toContain(`Cost: about ${(24 * COST_PER_CALL).toFixed(4)} USD`);
    const record = JSON.parse(read("2026-12-12T08-30-00-000Z-mail-classification.json")) as MailRunRecord;
    expect(record).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", measuresModel: true, transport: "claude-code" });
    expect(everything).not.toContain(TOKEN);
  });

  it("stops before anything runs when --provider anthropic has neither the key nor the token", async () => {
    const claude = fakeClaude(scoringAnswer);
    const { exitCode, stderr } = await run(["--task", "mail-classification", "--provider", "anthropic", "--model", "claude-haiku-5-5"], { env: {}, transport: noNetwork().transport, spawnClaude: claude.spawn });
    expect(exitCode).toBe(2);
    expect(stderr).toContain("JOB_RADAR_ANTHROPIC_API_KEY is not set, nor CLAUDE_CODE_OAUTH_TOKEN");
    expect(claude.calls).toHaveLength(0);
  });

  it("calibrates a real judge through the CLI for --judge-provider anthropic when only the OAuth token is set", async () => {
    // Says "supported" to every labelled statement: kappa 0, so its verdicts do not count and it makes no further call.
    const claude = fakeClaude((input) => {
      const count = (input.match(/^\d+\. Claim:/gm) ?? []).length;
      return cliResult({ result: JSON.stringify({ verdicts: Array.from({ length: count }, (_, index) => ({ id: index + 1, supported: true })) }) });
    });
    const network = noNetwork();
    const { exitCode, stdout, read, everything } = await run(["--task", "explanation", "--judge-provider", "anthropic", "--judge-model", "claude-haiku-5-5"], {
      env: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
      transport: network.transport,
      spawnClaude: claude.spawn,
    });
    expect(exitCode).toBe(0);
    expect(network.requests).toHaveLength(0);
    expect(claude.calls).toHaveLength(1);
    expect(stdout).toContain("Judge calibration (model claude-haiku-5-5, transport claude-code");
    expect(stdout).toContain("Judge verdicts: NOT counted");
    expect(stdout).toContain("not comparable 1:1 with a run over the API");
    expect(stdout).toContain(`Cost: about ${COST_PER_CALL.toFixed(4)} USD`);
    const record = JSON.parse(read("2026-12-12T08-30-00-000Z-explanation.json")) as { schemaVersion: number; transport: string; judge: { state: string; transport?: string } };
    expect(record).toMatchObject({ schemaVersion: 3, transport: "fake", judge: { state: "measured", transport: "claude-code" } });
    expect(everything).not.toContain(TOKEN);
  });

  it("stops before anything runs when --judge-provider anthropic has neither the key nor the token", async () => {
    const claude = fakeClaude(scoringAnswer);
    const { exitCode, stderr } = await run(["--task", "explanation", "--judge-provider", "anthropic", "--judge-model", "claude-haiku-5-5", "--no-record"], { env: {}, transport: noNetwork().transport, spawnClaude: claude.spawn });
    expect(exitCode).toBe(2);
    expect(stderr).toContain("JOB_RADAR_ANTHROPIC_API_KEY is not set, nor CLAUDE_CODE_OAUTH_TOKEN");
    expect(claude.calls).toHaveLength(0);
  });
});

describe("the Claude Code adapter", () => {
  const request = { model: "claude-haiku-5-5", prompt: "Classify this.", schema: { type: "object" as const } };

  it("names a rejected token as UNAUTHORIZED without repeating it", async () => {
    const { spawn } = fakeClaude(() => cliResult({ is_error: true, api_error_status: 401, result: `Failed to authenticate with ${TOKEN}`, total_cost_usd: 0 }));
    const provider = claudeCodeProvider({ oauthToken: TOKEN, spawn, env: {} });
    const error = await provider.generateStructured?.(request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "UNAUTHORIZED" });
    expect(String((error as Error).message)).not.toContain(TOKEN);
  });

  it("reports a reached usage limit as RATE_LIMITED and output that is no result as UNEXPECTED_RESPONSE", async () => {
    const limited = claudeCodeProvider({ oauthToken: TOKEN, spawn: fakeClaude(() => cliResult({ is_error: true, api_error_status: 429, result: "limit" })).spawn, env: {} });
    await expect(limited.generateStructured?.(request)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    const garbled = claudeCodeProvider({ oauthToken: TOKEN, spawn: fakeClaude(() => ({ exitCode: 1, stdout: "not json", stderr: "" })).spawn, env: {} });
    await expect(garbled.generateStructured?.(request)).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("counts the cost the CLI measured against the ceiling and refuses the request that would pass it", async () => {
    const { spawn, calls } = fakeClaude(() => cliResult({ result: "{}", total_cost_usd: 0.6 }));
    const ceiling = costCeiling({ limitUsd: 1 });
    const guarded = ceiling.guard(claudeCodeProvider({ oauthToken: TOKEN, spawn, env: {} }));
    await guarded.generateStructured?.(request);
    expect(ceiling.spentUsd).toBeCloseTo(0.6);
    await guarded.generateStructured?.(request);
    expect(ceiling.spentUsd).toBeCloseTo(1.2);
    await expect(guarded.generateStructured?.(request)).rejects.toMatchObject({ code: "COST_LIMIT_EXCEEDED" });
    expect(calls).toHaveLength(2);
  });

  it("refuses an empty token before anything runs", () => {
    expect(() => claudeCodeProvider({ oauthToken: "", spawn: fakeClaude(scoringAnswer).spawn })).toThrow(/CLAUDE_CODE_OAUTH_TOKEN is not set/);
  });

  it("says how to install the CLI when it is missing", async () => {
    const spawn = nodeSpawnClaude("job-radar-no-such-command");
    await expect(spawn(["-p"], { input: "", env: {}, timeoutMs: 5000 })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });
});
