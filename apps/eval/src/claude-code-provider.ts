import { spawn } from "node:child_process";
import { JobRadarError, type AiCapabilities, type AiProvider, type AiUsage, type StructuredAnswer, type StructuredRequest } from "@job-radar/core";

/** The environment variable that holds the OAuth token of a Claude subscription (made with `claude setup-token`). */
export const CLAUDE_CODE_TOKEN_VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN";

/** What one run of the Claude Code CLI gave back. `exitCode` is null when the process was killed. */
export interface ClaudeRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs the Claude Code CLI once with the arguments, the text on stdin and exactly the environment given (nothing of the
 * parent's is added). Fails with `INVALID_CONFIG` when the CLI is not installed and `NETWORK` when it runs past the timeout.
 */
export type SpawnClaude = (args: readonly string[], options: { input: string; env: Readonly<Record<string, string>>; timeoutMs: number }) => Promise<ClaudeRun>;

/** The Claude Code CLI as a child process; `command` is the executable, `claude` from the PATH by default. */
export function nodeSpawnClaude(command = "claude"): SpawnClaude {
  return (args, { input, env, timeoutMs }) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, [...args], { env: { ...env }, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (error.code === "ENOENT") reject(new JobRadarError("INVALID_CONFIG", `The Claude Code CLI ("${command}") is not installed; install it with "npm install -g @anthropic-ai/claude-code"`));
        else reject(new JobRadarError("NETWORK", `Could not start the Claude Code CLI: ${error.code ?? "unknown error"}`));
      });
      child.on("close", (exitCode) => {
        clearTimeout(timer);
        if (timedOut) reject(new JobRadarError("NETWORK", `The Claude Code CLI did not answer within ${Math.round(timeoutMs / 1000)} s`));
        else resolve({ exitCode, stdout, stderr });
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(input);
    });
}

/** The variables of the parent environment the CLI may see besides the token: the path, the home folder, the locale, a proxy. No API key. */
const PASSED_VARIABLES = ["PATH", "HOME", "TMPDIR", "LANG", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"] as const;

/** Structured generation over the CLI can take as long as over the API, and the CLI itself needs a few seconds to start. */
export const CLAUDE_CODE_TIMEOUT_MS = 120_000;

export interface ClaudeCodeProviderOptions {
  /** The OAuth token of the subscription: handed to the CLI in its environment only, never as an argument, on stdin or in a message. */
  oauthToken: string;
  /** Runs the CLI; the Node child process by default, a fake one in tests. */
  spawn?: SpawnClaude;
  /** The parent environment the passed variables are taken from; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  timeoutMs?: number;
}

/** A structured answer of the CLI, with the cost the CLI measured for it. The cost ceiling counts that instead of a price from the table. */
export interface MeasuredAnswer extends StructuredAnswer {
  /** `total_cost_usd` of the CLI: what the request would have cost at API prices. A subscription pays with its quota instead. */
  costUsd: number;
}

const CAPABILITIES: AiCapabilities = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The instructions that replace Claude Code's own system prompt: answer with JSON of the schema and nothing else. */
function systemPrompt(request: StructuredRequest): string {
  return `Answer with one JSON value that follows this JSON Schema, and nothing else: no prose, no Markdown code fence.\n\nJSON Schema:\n${JSON.stringify(request.schema)}`;
}

/** The arguments of one request: print mode, JSON output, the pinned model, no tools, one turn, no session kept, no MCP servers. */
function argumentsOf(request: StructuredRequest): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    request.model,
    "--system-prompt",
    systemPrompt(request),
    "--tools",
    "",
    "--max-turns",
    "1",
    "--no-session-persistence",
    "--strict-mcp-config",
  ];
}

/** A model may still wrap the JSON in a code fence; the fence is dropped, the rest is left to the schema check of the core. */
function withoutFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(text);
  return fenced?.[1] ?? text.trim();
}

function errorOf(body: Json): JobRadarError {
  const status = typeof body.api_error_status === "number" ? body.api_error_status : undefined;
  if (status === 401 || status === 403) return new JobRadarError("UNAUTHORIZED", `Claude Code answered with HTTP ${status}: the OAuth token in ${CLAUDE_CODE_TOKEN_VARIABLE} is missing, expired or not accepted`);
  if (status === 429) return new JobRadarError("RATE_LIMITED", "Claude Code answered with HTTP 429: the usage limit of the subscription is reached, try again later");
  if (status !== undefined && status >= 500) return new JobRadarError("NETWORK", `Claude Code answered with HTTP ${status}: the service is unavailable or overloaded`);
  const subtype = typeof body.subtype === "string" ? body.subtype : "unknown";
  return new JobRadarError("UNEXPECTED_RESPONSE", `Claude Code reported an error (${subtype}${status === undefined ? "" : `, HTTP ${status}`})`);
}

/** The input tokens are all the model read, the cached ones included; Claude Code reports them apart. */
function usageOf(body: Json): AiUsage | undefined {
  const { usage } = body;
  if (!isRecord(usage)) return undefined;
  const count = (name: string): number => (typeof usage[name] === "number" ? usage[name] : 0);
  if (typeof usage.input_tokens !== "number" || typeof usage.output_tokens !== "number") return undefined;
  return { inputTokens: count("input_tokens") + count("cache_creation_input_tokens") + count("cache_read_input_tokens"), outputTokens: count("output_tokens") };
}

/**
 * An eval-only adapter that asks Claude through Claude Code headless (`claude -p --output-format json`), authenticated
 * with the OAuth token of a subscription. The token goes into the environment of the CLI only; it is never sent to the
 * Messages API as an API key, and the CLI gets no API key, so it cannot fall back to one. Every request is one turn
 * without tools, with the instructions as the system prompt and the request on stdin; the answer is the `result` of
 * the CLI's JSON, checked and repaired by the core like any adapter's. There is no temperature setting, and the CLI
 * adds its own context around the request, so the numbers are not comparable 1:1 with a run over the API.
 */
export function claudeCodeProvider(options: ClaudeCodeProviderOptions): AiProvider {
  const { oauthToken } = options;
  if (oauthToken === "") throw new JobRadarError("UNAUTHORIZED", `${CLAUDE_CODE_TOKEN_VARIABLE} is not set: Claude Code needs the OAuth token of a subscription`);
  const run = options.spawn ?? nodeSpawnClaude();
  const parent = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? CLAUDE_CODE_TIMEOUT_MS;
  const env: Record<string, string> = { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  for (const name of PASSED_VARIABLES) {
    const value = parent[name];
    if (value !== undefined) env[name] = value;
  }
  env[CLAUDE_CODE_TOKEN_VARIABLE] = oauthToken;

  const scrub = (message: string): string => message.split(oauthToken).join("[token]");

  return {
    id: "anthropic",
    capabilities: CAPABILITIES,

    async generateStructured(request: StructuredRequest): Promise<MeasuredAnswer> {
      if (request.document) throw new JobRadarError("UNSUPPORTED_CAPABILITY", "The Claude Code adapter of the evals takes no PDF");
      const input = request.cachePrefix ? `${request.cachePrefix}\n\n${request.prompt}` : request.prompt;
      let result: ClaudeRun;
      try {
        result = await run(argumentsOf(request), { input, env, timeoutMs });
      } catch (error) {
        if (error instanceof JobRadarError) throw new JobRadarError(error.code, scrub(error.message));
        throw new JobRadarError("NETWORK", "The Claude Code CLI failed to run");
      }
      let body: unknown;
      try {
        body = JSON.parse(result.stdout);
      } catch {
        throw new JobRadarError("UNEXPECTED_RESPONSE", `The Claude Code CLI did not print its JSON result (exit code ${result.exitCode ?? "none"})`);
      }
      if (!isRecord(body) || body.type !== "result") throw new JobRadarError("UNEXPECTED_RESPONSE", "The output of the Claude Code CLI was not a result object");
      if (body.is_error === true || body.subtype !== "success") throw errorOf(body);
      if (typeof body.result !== "string" || body.result.trim() === "") throw new JobRadarError("UNEXPECTED_RESPONSE", "The result of the Claude Code CLI holds no text");
      if (typeof body.total_cost_usd !== "number" || !Number.isFinite(body.total_cost_usd) || body.total_cost_usd < 0) {
        throw new JobRadarError("UNEXPECTED_RESPONSE", "The result of the Claude Code CLI holds no total_cost_usd, so the cost ceiling cannot count it");
      }
      const usage = usageOf(body);
      return { text: withoutFence(body.result), costUsd: body.total_cost_usd, ...(usage ? { usage } : {}) };
    },
  };
}

/** The cost the CLI measured for an answer, when the answer carries one. */
export function measuredCostOf(answer: StructuredAnswer): number | undefined {
  return "costUsd" in answer && typeof answer.costUsd === "number" ? answer.costUsd : undefined;
}
