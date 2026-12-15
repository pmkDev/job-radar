import { describe, expect, it } from "vitest";
import {
  ANTHROPIC_DEFAULT_TIMEOUTS_MS,
  anthropicProvider,
  embed,
  generateStructured,
  instrumentAiProvider,
  JobRadarError,
  searchWeb,
  type AiCallRecord,
  type JsonSchema,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "@job-radar/core";

// The key is invented; it only has to be recognisable in outputs.
const KEY = "invented-anthropic-test-key";

const PERSON: JsonSchema = {
  type: "object",
  required: ["name", "years"],
  properties: { name: { type: "string" }, years: { type: "integer", minimum: 0 } },
};

interface Recording {
  transport: Transport;
  requests: TransportRequest[];
}

/** A transport that answers from a list, in order, and records what it was asked. */
function scripted(...answers: (TransportResponse | JobRadarError)[]): Recording {
  const requests: TransportRequest[] = [];
  const queue = [...answers];
  const transport: Transport = async (request) => {
    requests.push(request);
    const answer = queue.shift();
    if (!answer) throw new Error("no scripted answer left");
    if (answer instanceof JobRadarError) throw answer;
    return answer;
  };
  return { transport, requests };
}

function ok(body: unknown): TransportResponse {
  const text = JSON.stringify(body);
  return { status: 200, text, headers: {}, bytes: text.length };
}

function failed(status: number): TransportResponse {
  return { status, text: "", headers: {}, bytes: 0 };
}

function message(content: unknown[], usage = { input_tokens: 120, output_tokens: 30 }, stopReason = "end_turn") {
  return { id: "msg_invented", type: "message", role: "assistant", model: "claude-sonnet-5-5", content, stop_reason: stopReason, usage };
}

function bodyOf(request: TransportRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.body ?? "{}") as Record<string, unknown>;
}

describe("capabilities", () => {
  it("declares structured output, PDF input and web search, and no embeddings", async () => {
    const { transport, requests } = scripted();
    const provider = anthropicProvider({ transport, apiKey: KEY });
    expect(provider.capabilities).toEqual({ structuredOutput: true, pdfInput: true, embeddings: false, webSearch: true });
    await expect(embed(provider, { model: "m", texts: ["a"] })).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    expect(requests).toEqual([]);
  });
});

describe("structured generation", () => {
  it("sends the browser access header and the schema, and returns the validated answer with usage", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: '{"name":"Alex Example","years":7}' }])));
    const provider = anthropicProvider({ transport, apiKey: KEY });

    const result = await generateStructured(provider, { model: "claude-sonnet-5-5", prompt: "Extract the person", schema: PERSON });

    expect(result).toEqual({ value: { name: "Alex Example", years: 7 }, repaired: false });
    const [request] = requests;
    expect(request).toMatchObject({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: {
        "x-api-key": KEY,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        "content-type": "application/json",
      },
    });
    const body = bodyOf(request);
    expect(body).toMatchObject({ model: "claude-sonnet-5-5", messages: [{ role: "user", content: [{ type: "text", text: "Extract the person" }] }] });
    // Provider schema: objects are closed, bounds the provider rejects are left out.
    expect(body.output_config).toEqual({
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          required: ["name", "years"],
          additionalProperties: false,
          properties: { name: { type: "string" }, years: { type: "integer" } },
        },
      },
    });
  });

  it("reports the token usage of the answer", async () => {
    const { transport } = scripted(ok(message([{ type: "text", text: "{}" }], { input_tokens: 1500, output_tokens: 42 })));
    const answer = await anthropicProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(answer).toEqual({ text: "{}", usage: { inputTokens: 1500, outputTokens: 42 } });
  });

  it("sends the cache prefix as its own text block, marked cacheable, ahead of the prompt", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: "{}" }])));
    await anthropicProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", cachePrefix: "Instructions and profile", prompt: "The postings", schema: { type: "object" } });
    expect(bodyOf(requests[0]).messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Instructions and profile", cache_control: { type: "ephemeral" } },
          { type: "text", text: "The postings" },
        ],
      },
    ]);
  });

  it("sends a PDF as a base64 document block ahead of the prompt", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: '{"name":"Alex Example","years":3}' }])));
    const provider = anthropicProvider({ transport, apiKey: KEY });

    await generateStructured(provider, {
      model: "claude-sonnet-5-5",
      prompt: "Extract the CV",
      schema: PERSON,
      document: { mediaType: "application/pdf", base64: "JVBERi0xLjQK" },
    });

    expect(bodyOf(requests[0]).messages).toEqual([
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjQK" } },
          { type: "text", text: "Extract the CV" },
        ],
      },
    ]);
  });

  it("repairs an answer that does not follow the schema with one more request", async () => {
    const { transport, requests } = scripted(
      ok(message([{ type: "text", text: '{"name":"Alex Example"}' }])),
      ok(message([{ type: "text", text: '{"name":"Alex Example","years":2}' }])),
    );
    const result = await generateStructured(anthropicProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON });
    expect(result).toEqual({ value: { name: "Alex Example", years: 2 }, repaired: true });
    expect(requests).toHaveLength(2);
  });

  it("fails on an answer cut off at max_tokens without a repair request", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: '{"name":"Alex' }], { input_tokens: 5, output_tokens: 8192 }, "max_tokens")));
    await expect(generateStructured(anthropicProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
      message: expect.stringContaining("cut off"),
    });
    expect(requests).toHaveLength(1);
  });

  it("fails on a paused turn without a repair request", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: "{" }], undefined, "pause_turn")));
    await expect(generateStructured(anthropicProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    expect(requests).toHaveLength(1);
  });

  it("asks for a longer timeout for a PDF than for text, and lets the caller change both", async () => {
    const reply = ok(message([{ type: "text", text: '{"name":"Alex Example","years":2}' }]));
    const { transport, requests } = scripted(reply, reply, reply);
    const provider = anthropicProvider({ transport, apiKey: KEY });
    await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON });
    await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON, document: { mediaType: "application/pdf", base64: "AAAA" } });
    expect(requests[0]?.timeoutMs).toBe(ANTHROPIC_DEFAULT_TIMEOUTS_MS.structured);
    expect(requests[1]?.timeoutMs).toBe(ANTHROPIC_DEFAULT_TIMEOUTS_MS.pdf);
    expect(ANTHROPIC_DEFAULT_TIMEOUTS_MS.pdf).toBeGreaterThan(15_000);
    await generateStructured(anthropicProvider({ transport, apiKey: KEY, timeoutsMs: { structured: 5_000 } }), { model: "m", prompt: "p", schema: PERSON });
    expect(requests[2]?.timeoutMs).toBe(5_000);
  });

  it("keeps minItems of 0 and 1 and drops the other bounds from the sent schema", async () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["tags", "names", "score", "label"],
      properties: {
        tags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
        names: { type: "array", items: { type: "string" }, minItems: 3 },
        score: { type: "number", minimum: 0, maximum: 1 },
        label: { type: "string", minLength: 2 },
      },
    };
    const { transport, requests } = scripted(ok(message([{ type: "text", text: "{}" }])));
    await anthropicProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema });
    const sent = (bodyOf(requests[0]).output_config as { format: { schema: { properties: Record<string, Record<string, unknown>> } } }).format.schema.properties;
    expect(sent.tags).toEqual({ type: "array", items: { type: "string" }, minItems: 1 });
    expect(sent.names).toEqual({ type: "array", items: { type: "string" } });
    expect(sent.score).toEqual({ type: "number" });
    expect(sent.label).toEqual({ type: "string" });
  });

  it("keeps pattern in the sent schema, also on an optional string", async () => {
    const month = "^[0-9]{4}-(0[1-9]|1[0-2])$";
    const schema: JsonSchema = {
      type: "object",
      required: ["start", "end"],
      properties: { start: { type: "string", minLength: 1, pattern: month }, end: { type: ["string", "null"], pattern: month } },
    };
    const { transport, requests } = scripted(ok(message([{ type: "text", text: "{}" }])));
    await anthropicProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema });
    const sent = (bodyOf(requests[0]).output_config as { format: { schema: { properties: Record<string, Record<string, unknown>> } } }).format.schema.properties;
    expect(sent.start).toEqual({ type: "string", pattern: month });
    expect(sent.end).toEqual({ type: ["string", "null"], pattern: month });
  });

  it("fails with INVALID_MODEL_OUTPUT when the model refuses", async () => {
    const { transport } = scripted(ok(message([], { input_tokens: 5, output_tokens: 0 }, "refusal")));
    await expect(generateStructured(anthropicProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });
  });

  it("fails with UNEXPECTED_RESPONSE when the answer is not a message", async () => {
    const { transport } = scripted({ status: 200, text: "<html>", headers: {}, bytes: 6 }, ok({ content: "no list" }));
    const provider = anthropicProvider({ transport, apiKey: KEY });
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("web search", () => {
  const answer = message(
    [
      { type: "text", text: "I will search." },
      { type: "server_tool_use", id: "srvtoolu_invented", name: "web_search", input: { query: "example company hiring" } },
      {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu_invented",
        content: [{ type: "web_search_result", url: "https://example.test/about", title: "About Example Co", encrypted_content: "AAAA", page_age: "May 1, 2026" }],
      },
      {
        type: "text",
        text: "Example Co is hiring engineers.",
        citations: [
          { type: "web_search_result_location", url: "https://example.test/about", title: "About Example Co", encrypted_index: "BBBB", cited_text: "Example Co is growing its engineering team." },
          { type: "web_search_result_location", url: "https://example.test/jobs", title: "Jobs at Example Co", encrypted_index: "CCCC", cited_text: "Open positions" },
        ],
      },
      {
        type: "text",
        text: " It is based in Exampletown.",
        citations: [{ type: "web_search_result_location", url: "https://example.test/about", title: "About Example Co", encrypted_index: "DDDD", cited_text: "Exampletown office" }],
      },
    ],
    { input_tokens: 900, output_tokens: 210 },
  );

  it("offers the search tool and returns the text with deduplicated citations", async () => {
    const { transport, requests } = scripted(ok(answer));
    const provider = anthropicProvider({ transport, apiKey: KEY });

    const result = await searchWeb(provider, { model: "claude-haiku-5-5", query: "Is Example Co hiring?" });

    expect(result).toEqual({
      text: "I will search.Example Co is hiring engineers. It is based in Exampletown.",
      citations: [
        { url: "https://example.test/about", title: "About Example Co", quote: "Example Co is growing its engineering team." },
        { url: "https://example.test/jobs", title: "Jobs at Example Co", quote: "Open positions" },
      ],
      usage: { inputTokens: 900, outputTokens: 210 },
      searches: 1,
    });
    const body = bodyOf(requests[0]);
    expect(body).toMatchObject({
      model: "claude-haiku-5-5",
      messages: [{ role: "user", content: "Is Example Co hiring?" }],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }],
    });
    // Current models answer a forced tool choice with HTTP 400: the search is steered by the system prompt instead.
    expect(body).not.toHaveProperty("tool_choice");
    expect(body.system).toMatch(/web_search/);
    expect(requests[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  });

  it("maps a rate limit inside the tool result, and any other search error, to typed errors", async () => {
    const withError = (code: string) => ok(message([{ type: "web_search_tool_result", tool_use_id: "srvtoolu_invented", content: { type: "web_search_tool_result_error", error_code: code } }]));
    const { transport } = scripted(withError("too_many_requests"), withError("unavailable"));
    const provider = anthropicProvider({ transport, apiKey: KEY });
    await expect(searchWeb(provider, { model: "m", query: "q" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(searchWeb(provider, { model: "m", query: "q" })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("web search timeout and paused turns", () => {
  it("uses the long search timeout", async () => {
    const { transport, requests } = scripted(ok(message([{ type: "text", text: "A" }])));
    await searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" });
    expect(requests[0]?.timeoutMs).toBe(ANTHROPIC_DEFAULT_TIMEOUTS_MS.search);
  });

  it("continues a paused turn and adds up the usage", async () => {
    const paused = [{ type: "server_tool_use", id: "srvtoolu_a", name: "web_search", input: { query: "q" } }];
    const { transport, requests } = scripted(
      ok(message(paused, { input_tokens: 100, output_tokens: 10 }, "pause_turn")),
      ok(message([{ type: "text", text: "Done", citations: [{ type: "web_search_result_location", url: "https://example.test/a", title: "A", cited_text: "q" }] }], { input_tokens: 150, output_tokens: 20 })),
    );
    const result = await searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" });
    expect(result).toMatchObject({ text: "Done", usage: { inputTokens: 250, outputTokens: 30 } });
    expect(bodyOf(requests[1]).messages).toEqual([
      { role: "user", content: "q" },
      { role: "assistant", content: paused },
    ]);
  });

  it("gives up on a turn that stays paused", async () => {
    const pausedAnswer = () => ok(message([{ type: "text", text: "..." }], undefined, "pause_turn"));
    const { transport, requests } = scripted(pausedAnswer(), pausedAnswer(), pausedAnswer(), pausedAnswer());
    await expect(searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    expect(requests).toHaveLength(4);
  });
});

describe("web search stop reasons and the number of searches", () => {
  const search = (id: string) => ({ type: "server_tool_use", id, name: "web_search", input: { query: "q" } });

  it("fails with INVALID_MODEL_OUTPUT when the answer was cut off at the token limit, as a structured answer does", async () => {
    const { transport } = scripted(ok(message([search("srvtoolu_a"), { type: "text", text: "Example Co is hir" }], undefined, "max_tokens")));
    const error = await searchWeb(anthropicProvider({ transport, apiKey: KEY, maxTokens: 777 }), { model: "m", query: "q" }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect((error as JobRadarError).message).toContain("777");
  });

  it("fails when a continuation after a pause is cut off", async () => {
    const { transport } = scripted(ok(message([search("srvtoolu_a")], undefined, "pause_turn")), ok(message([{ type: "text", text: "Partial" }], undefined, "max_tokens")));
    await expect(searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("counts the searches that ran over all turns of the call, failed ones not included", async () => {
    const failedResult = { type: "web_search_tool_result", tool_use_id: "srvtoolu_b", content: { type: "web_search_tool_result_error", error_code: "unavailable" } };
    const cited = { type: "text", text: "Done", citations: [{ type: "web_search_result_location", url: "https://example.test/a", title: "A", cited_text: "q" }] };
    const { transport } = scripted(
      ok(message([search("srvtoolu_a"), search("srvtoolu_b"), failedResult], undefined, "pause_turn")),
      ok(message([search("srvtoolu_c"), cited])),
    );
    expect((await searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" })).searches).toBe(2);
  });

  it("reports 0 searches for an answer that ran none", async () => {
    const { transport } = scripted(ok(message([{ type: "text", text: "A" }])));
    expect((await searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" })).searches).toBe(0);
  });
});

describe("web search with a failed search among successful ones", () => {
  it("keeps the cited answer", async () => {
    const { transport } = scripted(
      ok(
        message([
          { type: "web_search_tool_result", tool_use_id: "srvtoolu_a", content: { type: "web_search_tool_result_error", error_code: "too_many_requests" } },
          { type: "text", text: "Answer", citations: [{ type: "web_search_result_location", url: "https://example.test/a", title: "A", cited_text: "q" }] },
        ]),
      ),
    );
    const result = await searchWeb(anthropicProvider({ transport, apiKey: KEY }), { model: "m", query: "q" });
    expect(result.citations).toEqual([{ url: "https://example.test/a", title: "A", quote: "q" }]);
  });
});

describe("errors", () => {
  async function codeFor(response: TransportResponse | JobRadarError): Promise<{ code: string; message: string }> {
    const provider = anthropicProvider({ transport: scripted(response).transport, apiKey: KEY });
    try {
      await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON });
    } catch (error) {
      if (error instanceof JobRadarError) return { code: error.code, message: error.message };
    }
    throw new Error("expected a JobRadarError");
  }

  it("maps statuses to the typed errors", async () => {
    expect((await codeFor(failed(401))).code).toBe("UNAUTHORIZED");
    expect((await codeFor(failed(403))).code).toBe("UNAUTHORIZED");
    expect((await codeFor(failed(429))).code).toBe("RATE_LIMITED");
    expect((await codeFor(failed(529))).code).toBe("NETWORK");
    expect((await codeFor(failed(500))).code).toBe("NETWORK");
    expect((await codeFor(failed(400))).code).toBe("UNEXPECTED_RESPONSE");
  });

  it("maps the credit-balance answer (HTTP 400) to UNAUTHORIZED and other 400 answers to UNEXPECTED_RESPONSE", async () => {
    const withBody = (message: string): TransportResponse => {
      const text = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } });
      return { status: 400, text, headers: {}, bytes: text.length };
    };
    const credit = await codeFor(withBody("Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing."));
    expect(credit.code).toBe("UNAUTHORIZED");
    expect(credit.message).toContain("credit balance");
    expect((await codeFor(withBody("max_tokens: field required"))).code).toBe("UNEXPECTED_RESPONSE");
    expect((await codeFor({ status: 400, text: "<html>", headers: {}, bytes: 6 })).code).toBe("UNEXPECTED_RESPONSE");
  });

  it("shows Anthropic's own error message of a 400 answer, shortened and without the key", async () => {
    const withBody = (message: string): TransportResponse => {
      const text = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } });
      return { status: 400, text, headers: {}, bytes: text.length };
    };
    const forced = await codeFor(withBody("tool_choice: type \"tool\" and \"any\" are not supported for this model."));
    expect(forced.message).toBe('Anthropic answered with HTTP 400: tool_choice: type "tool" and "any" are not supported for this model.');
    const long = await codeFor(withBody("x".repeat(1000)));
    expect(long.message.length).toBeLessThan(400);
    const leaked = await codeFor(withBody(`invalid x-api-key ${KEY}`));
    expect(leaked.message).not.toContain(KEY);
    // A key that straddles the length limit must not leak in part either.
    const straddling = await codeFor(withBody(`${"x".repeat(290)} ${KEY}`));
    expect(straddling.message).not.toContain(KEY.slice(0, 5));
    expect((await codeFor({ status: 400, text: "<html>", headers: {}, bytes: 6 })).message).toBe("Anthropic answered with HTTP 400");
  });

  it("asks the transport for the body of an error answer", async () => {
    const { transport, requests } = scripted(failed(400));
    await expect(generateStructured(anthropicProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON })).rejects.toBeDefined();
    expect(requests[0]?.errorBody).toBe(true);
  });

  it("passes a transport failure on as NETWORK and never shows the key in a message", async () => {
    const failure = await codeFor(new JobRadarError("NETWORK", `Could not reach api.anthropic.com: TypeError ${KEY}`));
    expect(failure.code).toBe("NETWORK");
    expect(failure.message).not.toContain(KEY);
    for (const status of [401, 429, 500, 400]) expect((await codeFor(failed(status))).message).not.toContain(KEY);
  });
});

describe("telemetry", () => {
  it("keeps the key, the prompt and the answer out of the call record", async () => {
    const { transport } = scripted(ok(message([{ type: "text", text: '{"name":"Alex Example","years":7}' }])), failed(401));
    const records: AiCallRecord[] = [];
    const provider = instrumentAiProvider(anthropicProvider({ transport, apiKey: KEY }), { record: (call) => records.push(call) });

    await generateStructured(provider, { model: "claude-sonnet-5-5", prompt: "Extract Alex Example", schema: PERSON });
    await generateStructured(provider, { model: "claude-sonnet-5-5", prompt: "Extract Alex Example", schema: PERSON }).catch(() => undefined);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ provider: "anthropic", operation: "structured", model: "claude-sonnet-5-5", usage: { inputTokens: 120, outputTokens: 30 } });
    expect(records[1]).toMatchObject({ failure: "UNAUTHORIZED" });
    const serialized = JSON.stringify(records);
    expect(serialized).not.toContain(KEY);
    expect(serialized).not.toContain("Alex Example");
  });
});
