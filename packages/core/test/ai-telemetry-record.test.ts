import { describe, expect, it } from "vitest";
import {
  AI_PRICE_TABLE_VERSION,
  costOfTokens,
  fakeAiProvider,
  generateStructured,
  embed,
  instrumentAiProvider,
  JobRadarError,
  labelOfScore,
  memoryRerankCache,
  rankJobs,
  reportAiCacheHit,
  type AiCallRecord,
  type AiProvider,
  type AiTelemetrySink,
  type JsonSchema,
  type ProfileVariant,
  type RankableJob,
} from "@job-radar/core";

/** Invented data only. */
const SCHEMA: JsonSchema = { type: "object", required: ["ok"], additionalProperties: false, properties: { ok: { type: "boolean" } } };
const TIMESTAMP = "2026-12-12T08:00:00.000Z";

function fakeSink(): { records: AiCallRecord[]; sink: AiTelemetrySink } {
  const records: AiCallRecord[] = [];
  return { records, sink: { record: (call) => records.push(call) } };
}

function steppingClock(): () => number {
  let time = 0;
  return () => (time += 40);
}

const context = { task: "reranking", promptVersion: "reranking@1", now: steppingClock(), timestamp: () => TIMESTAMP } as const;

/** Every field a record may hold, as a map that must cover every key of the record type: adding a field to `AiCallRecord` fails the typecheck here until it is listed and reviewed. */
const ALLOWED_FIELDS: Record<keyof AiCallRecord, true> = {
  timestamp: true,
  provider: true,
  operation: true,
  model: true,
  task: true,
  promptVersion: true,
  latencyMs: true,
  usage: true,
  cost: true,
  priceTableVersion: true,
  schemaFailures: true,
  retries: true,
  cacheHit: true,
  failure: true,
};
const ALLOWED_NESTED: Readonly<Record<string, readonly string[]>> = { usage: ["inputTokens", "outputTokens"], cost: ["status", "usd"] };

describe("the telemetry record of one AI call", () => {
  it("holds every field for a success of a priced model", async () => {
    const fake = fakeAiProvider({ structured: [{ text: '{"ok":true}', usage: { inputTokens: 50_000, outputTokens: 10_000 } }] });
    const { records, sink } = fakeSink();

    await generateStructured(instrumentAiProvider(fake.provider, sink, { ...context, now: steppingClock() }), { model: "claude-haiku-5-5", prompt: "p", schema: SCHEMA });

    expect(records).toEqual([
      {
        timestamp: TIMESTAMP,
        provider: "fake",
        operation: "structured",
        model: "claude-haiku-5-5",
        task: "reranking",
        promptVersion: "reranking@1",
        latencyMs: 40,
        usage: { inputTokens: 50_000, outputTokens: 10_000 },
        cost: { status: "estimated", usd: expect.closeTo(0.01, 10) },
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        schemaFailures: 0,
        retries: 0,
        cacheHit: false,
      },
    ]);
  });

  it("holds one record for a schema failure with one repair retry, costing both requests", async () => {
    const fake = fakeAiProvider({
      structured: [
        { text: "not json", usage: { inputTokens: 1_000_000, outputTokens: 0 } },
        { text: '{"ok":true}', usage: { inputTokens: 1_000_000, outputTokens: 0 } },
      ],
    });
    const { records, sink } = fakeSink();

    const result = await generateStructured(instrumentAiProvider(fake.provider, sink, context), { model: "claude-sonnet-5-5", prompt: "p", schema: SCHEMA });

    expect(result.value).toEqual({ ok: true });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ schemaFailures: 1, retries: 1, cacheHit: false, usage: { inputTokens: 2_000_000, outputTokens: 0 }, cost: { status: "estimated", usd: 4 } });
    expect(records[0]?.failure).toBeUndefined();
  });

  it("applies a long-prompt price per request, not to the sum of the retries", async () => {
    // Two requests of 60,000 input tokens each stay below the 100,000-token threshold of this model, though together they are above it.
    const fake = fakeAiProvider({
      structured: [
        { text: "nope", usage: { inputTokens: 60_000, outputTokens: 0 } },
        { text: '{"ok":true}', usage: { inputTokens: 60_000, outputTokens: 0 } },
      ],
    });
    const { records, sink } = fakeSink();

    await generateStructured(instrumentAiProvider(fake.provider, sink, context), { model: "claude-haiku-5-5", prompt: "p", schema: SCHEMA });

    expect(records[0]?.cost).toEqual({ status: "estimated", usd: (120_000 * 0.1) / 1_000_000 });
  });

  it("holds a record with the error code for a typed error", async () => {
    const failing: AiProvider = {
      id: "failing",
      capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false },
      async generateStructured() {
        throw new JobRadarError("RATE_LIMITED", "too many requests");
      },
    };
    const { records, sink } = fakeSink();

    await expect(generateStructured(instrumentAiProvider(failing, sink, context), { model: "claude-sonnet-5-5", prompt: "p", schema: SCHEMA })).rejects.toMatchObject({ code: "RATE_LIMITED" });

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "failing", failure: "RATE_LIMITED", cacheHit: false, task: "reranking", cost: { status: "unknown" } });
  });

  it("holds a cache-hit record with cost 0, not unknown, and no usage", () => {
    const { records, sink } = fakeSink();

    reportAiCacheHit(sink, { provider: "fake", operation: "structured", model: "claude-haiku-5-5", task: "reranking", promptVersion: "reranking@1" }, { timestamp: () => TIMESTAMP });

    expect(records).toEqual([
      {
        timestamp: TIMESTAMP,
        provider: "fake",
        operation: "structured",
        model: "claude-haiku-5-5",
        task: "reranking",
        promptVersion: "reranking@1",
        latencyMs: 0,
        cost: { status: "estimated", usd: 0 },
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        schemaFailures: 0,
        retries: 0,
        cacheHit: true,
      },
    ]);
  });

  it("writes a cache-hit record for the postings the rerank cache answered, and none for the ones that were sent", async () => {
    const job = (id: string): RankableJob => ({ id, source: "fakeboard", company: "Quillfeather Example GmbH", title: `Role ${id}`, locations: ["Berlin"], workModel: "remote", remote: true, url: `https://fakeboard.invalid/${id}` });
    const variant: ProfileVariant = { id: "v", label: "V", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] };
    const jobs = [job("p1"), job("p2"), job("p3")];
    const store = memoryRerankCache();
    const answer = (...scores: number[]): string => JSON.stringify({ results: scores.map((score, index) => ({ posting: index + 1, score, label: labelOfScore(score) })) });

    const first = fakeAiProvider({ structured: [answer(10, 20, 30)] });
    const firstSink = fakeSink();
    await rankJobs(jobs, variant, { rerank: { reranker: { provider: first.provider, model: "m" }, cache: { store, profileVersion: 1 }, telemetry: firstSink.sink } });
    expect(firstSink.records).toEqual([]);

    const second = fakeAiProvider({ structured: [] });
    const secondSink = fakeSink();
    await rankJobs(jobs, variant, { rerank: { reranker: { provider: second.provider, model: "m" }, cache: { store, profileVersion: 1 }, telemetry: secondSink.sink } });
    expect(second.requests).toEqual([]);
    expect(secondSink.records).toHaveLength(1);
    expect(secondSink.records[0]).toMatchObject({ cacheHit: true, cost: { status: "estimated", usd: 0 }, task: "reranking", promptVersion: "reranking@1", model: "m", provider: "fake" });
  });

  it("states an unknown cost for a model that is not in the price table, never zero", async () => {
    const fake = fakeAiProvider({ structured: [{ text: '{"ok":true}', usage: { inputTokens: 500, outputTokens: 5 } }] });
    const { records, sink } = fakeSink();

    await generateStructured(instrumentAiProvider(fake.provider, sink, context), { model: "unlisted-model:1b", prompt: "p", schema: SCHEMA });

    expect(records[0]?.cost).toEqual({ status: "unknown" });
    expect(records[0]?.priceTableVersion).toBe(AI_PRICE_TABLE_VERSION);
    expect(costOfTokens("unlisted-model:1b", { inputTokens: 500, outputTokens: 5 })).toBeUndefined();
  });

  it("states an unknown cost when a priced model's provider reported no usage", async () => {
    const fake = fakeAiProvider({ structured: ['{"ok":true}'] });
    const { records, sink } = fakeSink();

    await generateStructured(instrumentAiProvider(fake.provider, sink, context), { model: "claude-haiku-5-5", prompt: "p", schema: SCHEMA });

    expect(records[0]?.cost).toEqual({ status: "unknown" });
  });

  it("costs a local model at 0 when it reported tokens, and an embedding call at its input price", async () => {
    const fake = fakeAiProvider({
      structured: [{ text: '{"ok":true}', usage: { inputTokens: 900, outputTokens: 9 } }],
      embeddings: [{ vectors: [[0.1]], usage: { inputTokens: 1_000_000, outputTokens: 0 } }],
    });
    const { records, sink } = fakeSink();
    const provider = instrumentAiProvider(fake.provider, sink, context);

    await generateStructured(provider, { model: "qwen3:14b", prompt: "p", schema: SCHEMA });
    await embed(provider, { model: "gemini-embedding-2", texts: ["x"] });

    expect(records.map((record) => record.cost)).toEqual([{ status: "estimated", usd: 0 }, { status: "estimated", usd: 0.2 }]);
  });

  it("keeps the default sink a no-op: the provider is returned unchanged", () => {
    const fake = fakeAiProvider();
    expect(instrumentAiProvider(fake.provider)).toBe(fake.provider);
    expect(() => reportAiCacheHit({ record: () => { throw new Error("down"); } }, { provider: "p", operation: "structured", model: "m" })).not.toThrow();
  });
});

describe("telemetry privacy", () => {
  const MARKERS = ["MARKER-PROMPT-Quillfeather", "MARKER-ANSWER-Alex", "MARKER-PREFIX-profile", "MARKER-ERROR-message", "MARKER-KEY-sk-ant-api03", "MARKER-DOC-CVBYTES"];

  async function recordsOfEveryKindOfCall(): Promise<AiCallRecord[]> {
    const { records, sink } = fakeSink();
    const provider: AiProvider = {
      id: "scripted",
      capabilities: { structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true },
      async generateStructured(request) {
        if (request.prompt.includes("fail")) throw new JobRadarError("NETWORK", `${MARKERS[3]} ${MARKERS[4]}`);
        if (request.prompt.includes("repair")) return { text: "MARKER-ANSWER-Alex not json", usage: { inputTokens: 10, outputTokens: 2 } };
        return { text: '{"ok":true}', usage: { inputTokens: 10, outputTokens: 2 } };
      },
      async embed() {
        return { vectors: [[0.5]], usage: { inputTokens: 3, outputTokens: 0 } };
      },
      async searchWeb() {
        return { text: MARKERS[1] as string, citations: [{ url: "https://example.invalid/x", title: MARKERS[1] as string }] };
      },
    };
    const instrumented = instrumentAiProvider(provider, sink, context);
    const request = (prompt: string) => ({ model: "claude-haiku-5-5", prompt: `${prompt} ${MARKERS[0]}`, cachePrefix: MARKERS[2] as string, schema: SCHEMA, document: { mediaType: "application/pdf" as const, base64: MARKERS[5] as string } });

    await generateStructured(instrumented, request("ok"));
    await generateStructured(instrumented, request("repair")).catch(() => undefined);
    await generateStructured(instrumented, request("fail")).catch(() => undefined);
    await embed(instrumented, { model: "gemini-embedding-2", texts: [MARKERS[0] as string] });
    await instrumented.searchWeb?.({ model: "claude-sonnet-5-5", query: MARKERS[0] as string });
    reportAiCacheHit(sink, { provider: "scripted", operation: "structured", model: "claude-haiku-5-5", task: "reranking", promptVersion: "reranking@1" });
    return records;
  }

  it("keeps the prompt, the answer, the prefix, the document, the error message and the key out of every record", async () => {
    const records = await recordsOfEveryKindOfCall();
    expect(records.length).toBe(6);
    const written = JSON.stringify(records);
    for (const marker of MARKERS) expect(written).not.toContain(marker);
    expect(written).not.toContain("sk-ant");
  });

  it("holds only the allowed fields, also nested: a content-like field fails here", async () => {
    const records = await recordsOfEveryKindOfCall();
    for (const record of records) {
      for (const [key, value] of Object.entries(record)) {
        expect(Object.keys(ALLOWED_FIELDS), `field ${key}`).toContain(key);
        const nested = ALLOWED_NESTED[key];
        if (nested) for (const inner of Object.keys(value as object)) expect(nested, `field ${key}.${inner}`).toContain(inner);
      }
    }
  });
});

describe("the cost of a call whose answers are not all counted", () => {
  it("is unknown when one of two answers reported no usage, not a partial sum", async () => {
    const fake = fakeAiProvider({ structured: ["not json", { text: '{"ok":true}', usage: { inputTokens: 1_000, outputTokens: 10 } }] });
    const { records, sink } = fakeSink();

    await generateStructured(instrumentAiProvider(fake.provider, sink, context), { model: "claude-sonnet-5-5", prompt: "p", schema: SCHEMA });

    expect(records[0]).toMatchObject({ retries: 1, cost: { status: "unknown" } });
  });
});
