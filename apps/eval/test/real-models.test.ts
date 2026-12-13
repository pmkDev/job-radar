import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labelOfScore, type Transport, type TransportRequest } from "@job-radar/core";
import { runEval } from "../src/eval.js";
import type { FeatureExtractor } from "../src/node-embedder.js";
import type { RunRecord } from "../src/run-record.js";

// The keys are invented and look like no provider's: they only have to be recognisable in outputs.
const ANTHROPIC_KEY = "placeholder-anthropic-key";
const GEMINI_KEY = "placeholder-gemini-key";
const NOW = new Date("2026-12-12T08:30:00.000Z");

const RERANK_ENV = { JOB_RADAR_EVAL_RERANK_PROVIDER: "anthropic", JOB_RADAR_ANTHROPIC_API_KEY: ANTHROPIC_KEY };

/** How many postings the prompt of a request holds: the numbered blocks of the batch prompt, the last text of the user message. */
function postingsIn(request: TransportRequest): number {
  const body = JSON.parse(request.body ?? "{}") as { messages: { content: { text: string }[] }[] };
  const prompt = body.messages[0]?.content.at(-1)?.text ?? "";
  return (prompt.match(/^\[\d+\]$/gm) ?? []).length;
}

/** An Anthropic endpoint that scores every posting of a batch 50, so the answer is valid for any batch. */
function anthropicScoring(): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const count = postingsIn(request);
    const results = Array.from({ length: count }, (_, index) => ({ posting: index + 1, score: 50, label: labelOfScore(50) }));
    const text = JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ results }) }], stop_reason: "end_turn", usage: { input_tokens: 9000, output_tokens: 400 } });
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, requests };
}

async function run(args: string[], io: { env?: Record<string, string>; transport?: Transport; models?: { createExtractor?: (candidate: unknown, revision: string) => Promise<FeatureExtractor> } }) {
  const recordDirectory = join(mkdtempSync(join(tmpdir(), "job-radar-eval-real-")), "runs");
  let stdout = "";
  let stderr = "";
  const exitCode = await runEval(args, { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => NOW, env: {}, ...io } as Parameters<typeof runEval>[1]);
  const files = (() => {
    try {
      return readdirSync(recordDirectory);
    } catch {
      return [];
    }
  })();
  const recordFile = files.find((name) => name.endsWith(".json"));
  const record = recordFile === undefined ? undefined : (JSON.parse(readFileSync(join(recordDirectory, recordFile), "utf8")) as RunRecord);
  const everything = (): string => stdout + stderr + files.map((name) => readFileSync(join(recordDirectory, name), "utf8")).join("\n");
  return { exitCode, stdout, stderr, files, record, everything };
}

describe("eval command: real models chosen from the environment", () => {
  it("runs the fake models and says so when nothing is chosen", async () => {
    const { exitCode, stdout, record } = await run(["--stage", "reranked"], {});
    expect(exitCode).toBe(0);
    expect(stdout).toContain("reranking: fake model fake-reranker-v1");
    expect(stdout).toContain("embeddings: fake model fake-hashing-v1");
    expect(stdout).toContain("Only fake models ran");
    expect(record?.stageModels).toEqual([
      { stage: "dense", kind: "fake", provider: "fake", model: "fake-hashing-v1", transport: "fake" },
      { stage: "reranking", kind: "fake", provider: "fake", model: "fake-reranker-v1", transport: "fake" },
    ]);
    expect(record?.costCeilingUsd).toBeNull();
  });

  it("runs the fake reranker and names the missing key when the chosen provider has none", async () => {
    const { transport, requests } = anthropicScoring();
    const { exitCode, stdout, record } = await run(["--stage", "reranked"], { env: { JOB_RADAR_EVAL_RERANK_PROVIDER: "anthropic" }, transport });
    expect(exitCode).toBe(0);
    expect(requests).toHaveLength(0);
    expect(stdout).toContain("reranking: fake model (JOB_RADAR_ANTHROPIC_API_KEY is not set, nor CLAUDE_CODE_OAUTH_TOKEN)");
    expect(record?.stageModels.find((entry) => entry.stage === "reranking")).toMatchObject({ kind: "fake" });
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("reranks with the real provider, marks it real next to the fake embeddings, and checks no committed thresholds", async () => {
    const { transport, requests } = anthropicScoring();
    const { exitCode, stdout, record } = await run(["--stage", "reranked"], { env: RERANK_ENV, transport });
    expect(exitCode).toBe(0);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.headers["x-api-key"] === ANTHROPIC_KEY)).toBe(true);
    expect(stdout).toContain("reranking: REAL model claude-haiku-5-5 (anthropic)");
    expect(stdout).toContain("embeddings: fake model fake-hashing-v1");
    expect(stdout).toContain("A stage ran a fake model");
    expect(stdout).toContain("The reranker is a real model");
    expect(stdout).not.toContain("fake reranker");
    expect(stdout).not.toContain("Thresholds:");
    expect(stdout).toMatch(/Cost: about 0\.\d{4} USD of the ceiling of 1\.00 USD/);
    expect(record).toMatchObject({
      models: ["claude-haiku-5-5"],
      promptVersion: "reranking@1",
      costCeilingUsd: 1,
      stageModels: [
        { stage: "dense", kind: "fake", provider: "fake", model: "fake-hashing-v1", transport: "fake" },
        { stage: "reranking", kind: "real", provider: "anthropic", model: "claude-haiku-5-5", transport: "api" },
      ],
    });
    expect(record?.reranking?.failedBatches).toBe(0);
    expect(record?.ai.calls).toBe(requests.length);
    expect(record?.ai.estimatedUsd).toBeGreaterThan(0);
  });

  it("keeps the key out of the report, the record, the telemetry and every error message", async () => {
    const answering = anthropicScoring();
    const ok = await run(["--stage", "reranked"], { env: RERANK_ENV, transport: answering.transport });
    expect(ok.files.length).toBeGreaterThan(1);
    expect(ok.everything()).not.toContain(ANTHROPIC_KEY);

    // A server that echoes the key back in its refusal, and a transport that fails with the key in its message.
    const echo: Transport = async (request) => {
      const body = JSON.stringify({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${request.headers["x-api-key"]}` } });
      return { status: 401, text: body, headers: {}, bytes: body.length };
    };
    const refused = await run(["--stage", "reranked"], { env: RERANK_ENV, transport: echo });
    expect(refused.record?.reranking?.failedBatches).toBeGreaterThan(0);
    expect(refused.everything()).not.toContain(ANTHROPIC_KEY);
    const broken: Transport = async (request) => {
      throw new Error(`connect failed with ${request.headers["x-api-key"]}`);
    };
    const failed = await run(["--stage", "reranked"], { env: RERANK_ENV, transport: broken });
    expect(failed.everything()).not.toContain(ANTHROPIC_KEY);
  });

  it("stops before the estimate would pass the ceiling: some requests go, the rest do not, and no numbers are reported", async () => {
    const full = anthropicScoring();
    const reference = await run(["--stage", "reranked"], { env: RERANK_ENV, transport: full.transport });
    const totalUsd = reference.record?.ai.estimatedUsd ?? 0;
    expect(totalUsd).toBeGreaterThan(0);

    const limited = anthropicScoring();
    const ceiling = totalUsd / 2;
    const stopped = await run(["--stage", "reranked", "--cost-ceiling", String(ceiling)], { env: RERANK_ENV, transport: limited.transport });
    expect(stopped.exitCode).toBe(3);
    expect(stopped.stderr).toContain("would pass the ceiling");
    expect(limited.requests.length).toBeGreaterThan(0);
    expect(limited.requests.length).toBeLessThan(full.requests.length);
    // What was sent costs 9000 input and 400 output tokens at the table's price per request, and stays below the ceiling.
    const perRequest = reference.record !== undefined ? totalUsd / full.requests.length : 0;
    expect(limited.requests.length * perRequest).toBeLessThanOrEqual(ceiling);
    expect(stopped.stdout).not.toContain("variant");
    expect(stopped.record).toBeUndefined();
  });

  it("sends nothing with a ceiling of zero", async () => {
    const { transport, requests } = anthropicScoring();
    const { exitCode, stderr } = await run(["--stage", "reranked", "--cost-ceiling", "0"], { env: RERANK_ENV, transport });
    expect(exitCode).toBe(3);
    expect(stderr).toContain("ceiling");
    expect(requests).toHaveLength(0);
  });

  it("embeds with a local Ollama model without a key, marks the dense stage real and counts no cost", async () => {
    const requests: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      requests.push(request);
      const input = (JSON.parse(request.body ?? "{}") as { input: string[] }).input;
      const text = JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, index % 3, 0.5] })), usage: { prompt_tokens: 10 } });
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const { exitCode, stdout, record } = await run(["--stage", "dense", "--cost-ceiling", "0"], { env: { JOB_RADAR_EVAL_EMBEDDING_PROVIDER: "ollama" }, transport });
    expect(exitCode).toBe(0);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.headers["authorization"] === undefined)).toBe(true);
    expect(stdout).toContain("embeddings: REAL model nomic-embed-text:v1.5 (ollama)");
    expect(stdout).not.toContain("Thresholds:");
    expect(record?.stageModels).toEqual([{ stage: "dense", kind: "real", provider: "ollama", model: "nomic-embed-text:v1.5", transport: "api" }]);
    expect(record?.costCeilingUsd).toBe(0);
  });

  it("embeds with a Gemini model through the key in the environment and counts the estimate against the ceiling", async () => {
    const requests: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      requests.push(request);
      const texts = (JSON.parse(request.body ?? "{}") as { requests: unknown[] }).requests ?? [];
      const text = JSON.stringify({ embeddings: texts.map((_, index) => ({ values: [1, index % 5, 0.25] })) });
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const { exitCode, stdout, everything, record } = await run(["--stage", "dense"], { env: { JOB_RADAR_EVAL_EMBEDDING_PROVIDER: "gemini", JOB_RADAR_GEMINI_API_KEY: GEMINI_KEY }, transport });
    expect(exitCode).toBe(0);
    expect(requests.length).toBeGreaterThan(0);
    expect(stdout).toContain("embeddings: REAL model gemini-embedding-2 (gemini)");
    expect(everything()).not.toContain(GEMINI_KEY);
    expect(record?.stageModels).toEqual([{ stage: "dense", kind: "real", provider: "gemini", model: "gemini-embedding-2", transport: "api" }]);
  });

  it("embeds with the app's browser model through the Node embedder, with a fake extractor instead of weights", async () => {
    const extractor: FeatureExtractor = async (texts) => ({ tolist: () => texts.map((text) => [text.length % 7, text.length % 11, 1]) });
    const { exitCode, stdout, record } = await run(["--stage", "dense"], { env: { JOB_RADAR_EVAL_EMBEDDING_PROVIDER: "browser" }, models: { createExtractor: async () => extractor } });
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/embeddings: REAL model browser\/Xenova\/multilingual-e5-small@[0-9a-f]{12} \(browser\)/);
    expect(record?.stageModels[0]).toMatchObject({ stage: "dense", kind: "real", provider: "browser" });
  });

  it("refuses an unknown provider, a model that is not pinned, a bad ceiling, and real models with --search or --update-baseline", async () => {
    const { transport, requests } = anthropicScoring();
    const unknown = await run(["--stage", "reranked"], { env: { JOB_RADAR_EVAL_RERANK_PROVIDER: "nowhere" }, transport });
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stderr).toContain("JOB_RADAR_EVAL_RERANK_PROVIDER must be one of anthropic, gemini, ollama");
    const latest = await run(["--stage", "reranked"], { env: { ...RERANK_ENV, JOB_RADAR_EVAL_RERANK_MODEL: "claude-haiku-latest" }, transport });
    expect(latest.exitCode).toBe(2);
    expect(latest.stderr).toContain("not a fixed version");
    const negative = await run(["--stage", "reranked", "--cost-ceiling", "-1"], { env: RERANK_ENV, transport });
    expect(negative.exitCode).toBe(2);
    const search = await run(["--stage", "reranked", "--search"], { env: RERANK_ENV, transport });
    expect(search.exitCode).toBe(2);
    expect(search.stderr).toContain("--search");
    const baseline = await run(["--stage", "reranked", "--update-baseline", join(tmpdir(), "never-written.json")], { env: RERANK_ENV, transport });
    expect(baseline.exitCode).toBe(2);
    const mail = await run(["--task", "mail-classification", "--cost-ceiling", "1"], {});
    expect(mail.exitCode).toBe(2);
    expect(requests).toHaveLength(0);
  });
});
