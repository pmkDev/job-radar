import { describe, expect, it } from "vitest";
import {
  AI_PRICE_TABLE_VERSION,
  embed,
  fakeAiProvider,
  generateStructured,
  instrumentAiProvider,
  JobRadarError,
  noopTelemetrySink,
  searchWeb,
  webSearchUsdPerSearch,
  type AiCallRecord,
  type AiProvider,
  type JsonSchema,
} from "@job-radar/core";

const PERSON: JsonSchema = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: { name: { type: "string" } },
};

function collector(): { records: AiCallRecord[]; sink: { record(call: AiCallRecord): void } } {
  const records: AiCallRecord[] = [];
  return { records, sink: { record: (call) => records.push(call) } };
}

/** A clock that advances by 25 ms per reading. */
function steppingClock(): () => number {
  let time = 0;
  return () => (time += 25);
}

describe("instrumentAiProvider", () => {
  it("reports one record per structured call with latency, usage and no retries", async () => {
    const fake = fakeAiProvider({ structured: [{ text: '{"name":"Alex Example"}', usage: { inputTokens: 120, outputTokens: 8 } }] });
    const { records, sink } = collector();
    const provider = instrumentAiProvider(fake.provider, sink, { now: steppingClock() });

    const result = await generateStructured(provider, { model: "m-1", prompt: "Extract", schema: PERSON });

    expect(result.value).toEqual({ name: "Alex Example" });
    expect(records).toEqual([
      {
        timestamp: expect.any(String),
        provider: "fake",
        operation: "structured",
        model: "m-1",
        latencyMs: 25,
        usage: { inputTokens: 120, outputTokens: 8 },
        cost: { status: "unknown" },
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        schemaFailures: 0,
        retries: 0,
        cacheHit: false,
      },
    ]);
  });

  it("counts the repair attempt as a retry and the invalid answer as a schema failure, in one record", async () => {
    const fake = fakeAiProvider({
      structured: [
        { text: "not json", usage: { inputTokens: 100, outputTokens: 5 } },
        { text: '{"name":"Alex Example"}', usage: { inputTokens: 140, outputTokens: 8 } },
      ],
    });
    const { records, sink } = collector();
    const provider = instrumentAiProvider(fake.provider, sink, { now: steppingClock() });

    await generateStructured(provider, { model: "m-1", prompt: "Extract", schema: PERSON });

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ usage: { inputTokens: 240, outputTokens: 13 }, schemaFailures: 1, retries: 1 });
    expect(records[0]?.failure).toBeUndefined();
  });

  it("records a failure by its code when the answer stays invalid", async () => {
    const fake = fakeAiProvider({ structured: ["nope", '{"name":1}'] });
    const { records, sink } = collector();
    const provider = instrumentAiProvider(fake.provider, sink);

    await expect(generateStructured(provider, { model: "m-1", prompt: "Extract", schema: PERSON })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ failure: "INVALID_MODEL_OUTPUT", schemaFailures: 2, retries: 1 });
  });

  it("records a failure when the provider itself fails, counting the request that was sent", async () => {
    const fake = fakeAiProvider({ structured: ["nope"] });
    const { records, sink } = collector();
    const provider = instrumentAiProvider(fake.provider, sink);

    await expect(generateStructured(provider, { model: "m-1", prompt: "Extract", schema: PERSON })).rejects.toBeInstanceOf(JobRadarError);

    expect(records[0]).toMatchObject({ failure: "UNEXPECTED_RESPONSE", schemaFailures: 1, retries: 1 });
  });

  it("adds the per-search charge of the provider to the cost of a web search call", async () => {
    const run = async (id: string, model: string, searches: number | undefined) => {
      const fake = fakeAiProvider({ searches: [{ text: "Answer", citations: [], usage: { inputTokens: 1_000_000, outputTokens: 0 }, ...(searches === undefined ? {} : { searches }) }] });
      const { records, sink } = collector();
      await searchWeb(instrumentAiProvider({ ...fake.provider, id }, sink), { model, query: "q" });
      return records[0]?.cost;
    };
    // Tokens: 1,000,000 input tokens of the model; searches on top at the provider's price.
    expect(await run("anthropic", "claude-sonnet-5-5", 3)).toEqual({ status: "estimated", usd: 2 + 3 * (webSearchUsdPerSearch("anthropic") ?? Number.NaN) });
    expect(await run("gemini", "gemini-3.5-flash", 2)).toEqual({ status: "estimated", usd: 1.5 + 2 * (webSearchUsdPerSearch("gemini") ?? Number.NaN) });
    expect(await run("gemini", "gemini-3.5-flash", 0)).toEqual({ status: "estimated", usd: 1.5 });
    // A provider that reports no count is charged for its tokens only.
    expect(await run("gemini", "gemini-3.5-flash", undefined)).toEqual({ status: "estimated", usd: 1.5 });
    // Searches of a provider with no search price cannot be priced.
    expect(await run("someone-else", "claude-sonnet-5-5", 1)).toEqual({ status: "unknown" });
  });

  it("reports embedding and search calls", async () => {
    const fake = fakeAiProvider({
      embeddings: [{ vectors: [[0.1, 0.2]], usage: { inputTokens: 4, outputTokens: 0 } }],
      searches: [{ text: "Answer", citations: [] }],
    });
    const { records, sink } = collector();
    const provider = instrumentAiProvider(fake.provider, sink, { now: steppingClock() });

    await embed(provider, { model: "e-1", texts: ["x"] });
    await searchWeb(provider, { model: "s-1", query: "q" });

    expect(records.map((record) => [record.operation, record.model, record.retries, record.schemaFailures])).toEqual([
      ["embeddings", "e-1", 0, 0],
      ["webSearch", "s-1", 0, 0],
    ]);
    expect(records[0]?.usage).toEqual({ inputTokens: 4, outputTokens: 0 });
    expect(records[1]?.usage).toBeUndefined();
  });

  it("never reports the prompt, the answer, a document, an error message or a key", async () => {
    const secretPrompt = "PROMPT-with-sk-ant-api03-SECRETKEY";
    const secretAnswer = '{"name":"ANSWER-Person"}';
    const throwing: AiProvider = {
      id: "keyed",
      capabilities: { structuredOutput: true, pdfInput: true, embeddings: false, webSearch: false },
      async generateStructured(request) {
        if (request.prompt.startsWith("fail")) throw new JobRadarError("NETWORK", "request with key sk-ant-api03-SECRETKEY failed");
        return { text: secretAnswer };
      },
    };
    const { records, sink } = collector();
    const provider = instrumentAiProvider(throwing, sink);

    await generateStructured(provider, { model: "m-1", prompt: secretPrompt, schema: PERSON, document: { mediaType: "application/pdf", base64: "CVBYTES" } });
    await expect(generateStructured(provider, { model: "m-1", prompt: "fail sk-ant-api03-SECRETKEY", schema: PERSON })).rejects.toBeDefined();

    expect(records).toHaveLength(2);
    expect(records[1]?.failure).toBe("NETWORK");
    const reported = JSON.stringify(records);
    for (const secret of ["SECRETKEY", "PROMPT", "ANSWER-Person", "CVBYTES", "sk-ant", "failed"]) expect(reported).not.toContain(secret);
  });

  it("keeps the capabilities and does not break a call when the sink throws", async () => {
    const capabilities = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };
    const structuredOnly: AiProvider = { id: "plain", capabilities, generateStructured: async () => ({ text: '{"name":"A"}' }) };
    const provider = instrumentAiProvider(structuredOnly, { record: () => { throw new Error("sink down"); } });

    expect(provider.capabilities).toEqual(capabilities);
    expect(provider.embed).toBeUndefined();
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).resolves.toMatchObject({ value: { name: "A" } });
  });

  it("returns the provider itself with the default sink, so nothing is added", () => {
    const fake = fakeAiProvider();
    expect(instrumentAiProvider(fake.provider)).toBe(fake.provider);
    expect(instrumentAiProvider(fake.provider, noopTelemetrySink)).toBe(fake.provider);
    expect(
      noopTelemetrySink.record({
        timestamp: "2026-01-01T00:00:00.000Z",
        provider: "x",
        operation: "structured",
        model: "m",
        latencyMs: 1,
        cost: { status: "unknown" },
        priceTableVersion: AI_PRICE_TABLE_VERSION,
        schemaFailures: 0,
        retries: 0,
        cacheHit: false,
      }),
    ).toBeUndefined();
  });
});
