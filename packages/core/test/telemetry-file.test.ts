import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeAiProvider, instrumentAiProvider, summarizeAiCalls, type AiCallRecord } from "@job-radar/core";
import { jsonlTelemetrySink, readTelemetryFile } from "@job-radar/core/node";

/** Invented data only. */
const RECORD: AiCallRecord = {
  timestamp: "2026-12-12T08:00:00.000Z",
  provider: "fake",
  operation: "structured",
  model: "model-a",
  task: "reranking",
  promptVersion: "reranking@1",
  latencyMs: 12,
  usage: { inputTokens: 100, outputTokens: 20 },
  cost: { status: "estimated", usd: 0.001 },
  priceTableVersion: "test",
  schemaFailures: 0,
  retries: 0,
  cacheHit: false,
};
const OTHER: AiCallRecord = { ...RECORD, operation: "embeddings", model: "model-b", cost: { status: "unknown" }, cacheHit: true, failure: "UNEXPECTED_RESPONSE" };
delete (OTHER as { usage?: unknown }).usage;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "telemetry-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("jsonlTelemetrySink", () => {
  it("writes one line per record, in a folder it creates, and reads the same records back", async () => {
    const file = join(folder, "nested", "calls.jsonl");
    const sink = jsonlTelemetrySink(file);
    sink.record(RECORD);
    sink.record(OTHER);
    expect(readFileSync(file, "utf8").split("\n").filter((line) => line !== "")).toHaveLength(2);
    expect(await readTelemetryFile(file)).toEqual([RECORD, OTHER]);
  });

  it("reads on when the last line is partly written, and skips stray lines", async () => {
    const file = join(folder, "calls.jsonl");
    const sink = jsonlTelemetrySink(file);
    sink.record(RECORD);
    appendFileSync(file, "\nnot json\n{\"provider\":\"x\"}\n");
    sink.record(OTHER);
    appendFileSync(file, `\n${JSON.stringify(RECORD).slice(0, 40)}`);
    expect(await readTelemetryFile(file)).toEqual([RECORD, OTHER]);
    sink.record(RECORD);
    expect(await readTelemetryFile(file)).toEqual([RECORD, OTHER, RECORD]);
  });

  it("finds no records in a missing file", async () => {
    expect(await readTelemetryFile(join(folder, "none.jsonl"))).toEqual([]);
  });

  it("holds only the record's own fields, never the prompt or the answer", async () => {
    const file = join(folder, "calls.jsonl");
    const { provider } = fakeAiProvider({ structured: [{ text: '{"ok":"SECRET-ANSWER"}', usage: { inputTokens: 5, outputTokens: 2 } }] });
    const instrumented = instrumentAiProvider(provider, jsonlTelemetrySink(file), { task: "reranking" });
    await instrumented.generateStructured?.({ model: "model-a", prompt: "SECRET-PROMPT-TEXT", schema: { type: "object" } });
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("SECRET-PROMPT-TEXT");
    expect(text).not.toContain("SECRET-ANSWER");
    const records = await readTelemetryFile(file);
    expect(records).toHaveLength(1);
    expect(summarizeAiCalls(records)).toMatchObject({ calls: 1, inputTokens: 5, outputTokens: 2 });
  });

  it("does not break the call when the file cannot be written", async () => {
    const { provider } = fakeAiProvider({ structured: ['{"ok":true}'] });
    const instrumented = instrumentAiProvider(provider, jsonlTelemetrySink(folder));
    await expect(instrumented.generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } })).resolves.toBeDefined();
  });
});

describe("summarizeAiCalls", () => {
  it("adds calls, tokens and estimated cost, and counts unknown costs apart", () => {
    expect(summarizeAiCalls([RECORD, RECORD, OTHER])).toEqual({ calls: 3, cacheHits: 1, inputTokens: 200, outputTokens: 40, estimatedUsd: 0.002, unknownCostCalls: 1, failedCalls: 1 });
  });
});
