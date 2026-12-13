import { describe, expect, it } from "vitest";
import {
  embed,
  generateStructured,
  geminiProvider,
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
const KEY = "invented-gemini-test-key";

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

/** An error answer in the shape Gemini sends: `{ error: { code, message, status, details } }`. */
function failedWith(status: number, error: { message: string; status: string; reason?: string }): TransportResponse {
  const text = JSON.stringify({
    error: {
      code: status,
      message: error.message,
      status: error.status,
      ...(error.reason ? { details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: error.reason, domain: "googleapis.com" }] } : {}),
    },
  });
  return { status, text, headers: {}, bytes: text.length };
}

const INVALID_KEY = failedWith(400, { message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", reason: "API_KEY_INVALID" });
const UNKNOWN_MODEL = failedWith(404, { message: "models/retired-model is not found for API version v1beta, or is not supported for generateContent.", status: "NOT_FOUND" });

const USAGE = { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 };

function answer(parts: unknown[], extra: Record<string, unknown> = {}, usageMetadata: unknown = USAGE) {
  return {
    candidates: [{ content: { role: "model", parts }, finishReason: "STOP", index: 0, ...extra }],
    usageMetadata,
    modelVersion: "gemini-3.5-flash",
  };
}

function bodyOf(request: TransportRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.body ?? "{}") as Record<string, unknown>;
}

describe("capabilities", () => {
  it("declares structured output, PDF input, embeddings and web search", () => {
    const provider = geminiProvider({ transport: scripted().transport, apiKey: KEY });
    expect(provider.id).toBe("gemini");
    expect(provider.capabilities).toEqual({ structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true });
  });
});

describe("structured generation", () => {
  it("sends the key only in the header, with the schema, and returns the validated answer", async () => {
    const { transport, requests } = scripted(ok(answer([{ text: '{"name":"Alex Example","years":7}' }])));
    const provider = geminiProvider({ transport, apiKey: KEY });

    const result = await generateStructured(provider, { model: "gemini-3.5-flash", prompt: "Extract the person", schema: PERSON });

    expect(result).toEqual({ value: { name: "Alex Example", years: 7 }, repaired: false });
    const [request] = requests;
    expect(request).toMatchObject({
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent",
      method: "POST",
      headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
    });
    // Only the two headers a browser preflight is known to accept.
    expect(Object.keys(request?.headers ?? {}).sort()).toEqual(["content-type", "x-goog-api-key"]);
    expect(bodyOf(request)).toEqual({
      contents: [{ role: "user", parts: [{ text: "Extract the person" }] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: PERSON, maxOutputTokens: 8192 },
    });
  });

  it("sends the cache prefix ahead of the prompt in the same part, so that implicit caching can reuse it", async () => {
    const { transport, requests } = scripted(ok(answer([{ text: "{}" }])));
    await geminiProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", cachePrefix: "Instructions and profile", prompt: "The postings", schema: { type: "object" } });
    expect(bodyOf(requests[0]).contents).toEqual([{ role: "user", parts: [{ text: "Instructions and profile\n\nThe postings" }] }]);
  });

  it("reports the token usage, with thinking tokens counted as output and tool prompts as input", async () => {
    const usage = { promptTokenCount: 1500, candidatesTokenCount: 42, thoughtsTokenCount: 100, toolUsePromptTokenCount: 8 };
    const { transport } = scripted(ok(answer([{ text: "{}" }], {}, usage)));
    const result = await geminiProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(result).toEqual({ text: "{}", usage: { inputTokens: 1508, outputTokens: 142 } });
  });

  it("leaves thought parts out of the answer", async () => {
    const { transport } = scripted(ok(answer([{ text: "thinking about it", thought: true }, { text: '{"a":' }, { text: "1}" }])));
    const result = await geminiProvider({ transport, apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(result?.text).toBe('{"a":1}');
  });

  it("sends a PDF as inline data ahead of the prompt", async () => {
    const { transport, requests } = scripted(ok(answer([{ text: '{"name":"Alex Example","years":3}' }])));
    const provider = geminiProvider({ transport, apiKey: KEY });

    await generateStructured(provider, {
      model: "gemini-3.5-flash",
      prompt: "Extract the CV",
      schema: PERSON,
      document: { mediaType: "application/pdf", base64: "JVBERi0xLjQK" },
    });

    expect(bodyOf(requests[0]).contents).toEqual([
      { role: "user", parts: [{ inline_data: { mime_type: "application/pdf", data: "JVBERi0xLjQK" } }, { text: "Extract the CV" }] },
    ]);
  });

  it("repairs an answer that does not follow the schema with one more request", async () => {
    const { transport, requests } = scripted(
      ok(answer([{ text: '{"name":"Alex Example"}' }])),
      ok(answer([{ text: '{"name":"Alex Example","years":2}' }])),
    );
    const result = await generateStructured(geminiProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON });
    expect(result).toEqual({ value: { name: "Alex Example", years: 2 }, repaired: true });
    expect(requests).toHaveLength(2);
  });

  it("fails with INVALID_MODEL_OUTPUT when the request or the answer is blocked", async () => {
    const { transport } = scripted(
      ok({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 5 } }),
      ok({ candidates: [{ finishReason: "SAFETY" }] }),
    );
    const provider = geminiProvider({ transport, apiKey: KEY });
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("fails with INVALID_MODEL_OUTPUT when the answer was cut off or blocked, although it holds partial text", async () => {
    const { transport } = scripted(
      ok(answer([{ text: '{"name":"Ada","ye' }], { finishReason: "MAX_TOKENS" })),
      ok(answer([{ text: '{"name":"Ada"' }], { finishReason: "SAFETY" })),
      ok(answer([{ text: "Partial" }], { finishReason: "RECITATION" })),
    );
    const provider = geminiProvider({ transport, apiKey: KEY });
    const cutOff = await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON }).catch((caught: unknown) => caught);
    expect(cutOff).toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect((cutOff as JobRadarError).message).toContain("8192");
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(searchWeb(provider, { model: "m", query: "q" })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("fails with UNEXPECTED_RESPONSE when the answer is not a Gemini answer", async () => {
    const { transport } = scripted(
      { status: 200, text: "<html>", headers: {}, bytes: 6 },
      ok({ candidates: "none" }),
      ok(answer([], { finishReason: "OTHER" })),
    );
    const provider = geminiProvider({ transport, apiKey: KEY });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    }
  });
});

describe("embeddings", () => {
  const vectors = { embeddings: [{ values: [0.1, 0.2, 0.3] }, { values: [0.4, 0.5, 0.6] }] };

  it("sends one batch request and returns one vector per text, in order", async () => {
    const { transport, requests } = scripted(ok(vectors));
    const provider = geminiProvider({ transport, apiKey: KEY });

    const result = await embed(provider, { model: "gemini-embedding-2", texts: ["first text", "zweiter Text"] });

    expect(result).toEqual({ vectors: [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]] });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents",
      headers: { "x-goog-api-key": KEY },
    });
    expect(bodyOf(requests[0])).toEqual({
      requests: [
        { model: "models/gemini-embedding-2", content: { parts: [{ text: "first text" }] } },
        { model: "models/gemini-embedding-2", content: { parts: [{ text: "zweiter Text" }] } },
      ],
    });
  });

  it("splits more than 100 texts into several requests and keeps the order", async () => {
    const texts = Array.from({ length: 101 }, (_, index) => `text ${index}`);
    const { transport, requests } = scripted(
      ok({ embeddings: texts.slice(0, 100).map((_, index) => ({ values: [index] })) }),
      ok({ embeddings: [{ values: [100] }] }),
    );
    const result = await embed(geminiProvider({ transport, apiKey: KEY }), { model: "gemini-embedding-2", texts });
    expect(requests.map((request) => (bodyOf(request).requests as unknown[]).length)).toEqual([100, 1]);
    expect(result.vectors.map((vector) => vector[0])).toEqual(texts.map((_, index) => index));
  });

  it("sends no request for no texts", async () => {
    const { transport, requests } = scripted();
    expect(await embed(geminiProvider({ transport, apiKey: KEY }), { model: "gemini-embedding-2", texts: [] })).toEqual({ vectors: [] });
    expect(requests).toEqual([]);
  });

  it("reports the usage of all batches, and none when a batch has no usage so that the sum is not undercounted", async () => {
    const texts = Array.from({ length: 150 }, (_, index) => `text ${index}`);
    const batch = (count: number, usageMetadata?: unknown) => ok({ embeddings: Array.from({ length: count }, () => ({ values: [1] })), ...(usageMetadata ? { usageMetadata } : {}) });
    const complete = scripted(batch(100, { promptTokenCount: 400 }), batch(50, { promptTokenCount: 200 }));
    expect((await embed(geminiProvider({ transport: complete.transport, apiKey: KEY }), { model: "m", texts })).usage).toEqual({ inputTokens: 600, outputTokens: 0 });
    for (const answers of [[batch(100, { promptTokenCount: 400 }), batch(50)], [batch(100), batch(50, { promptTokenCount: 200 })]]) {
      const partial = await embed(geminiProvider({ transport: scripted(...answers).transport, apiKey: KEY }), { model: "m", texts });
      expect(partial.vectors).toHaveLength(150);
      expect(partial.usage).toBeUndefined();
    }
  });

  it("fails with UNEXPECTED_RESPONSE when the count or a vector is wrong", async () => {
    const { transport } = scripted(ok({ embeddings: [{ values: [1] }] }), ok({ embeddings: [{ values: ["x"] }, { values: [1] }] }));
    const provider = geminiProvider({ transport, apiKey: KEY });
    await expect(embed(provider, { model: "m", texts: ["a", "b"] })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await expect(embed(provider, { model: "m", texts: ["a", "b"] })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("grounded web search", () => {
  const grounded = answer(
    [{ text: "Example Co is hiring engineers. It is based in Exampletown." }],
    {
      groundingMetadata: {
        webSearchQueries: ["example co hiring"],
        searchEntryPoint: { renderedContent: "<div></div>" },
        groundingChunks: [
          { web: { uri: "https://redirect.example.test/grounding/AAAA", title: "example.test" } },
          { web: { uri: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test" } },
          { web: { uri: "https://redirect.example.test/grounding/AAAA", title: "example.test" } },
          { retrievedContext: { uri: "ignored" } },
        ],
        groundingSupports: [{ segment: { startIndex: 0, endIndex: 31, text: "Example Co is hiring engineers." }, groundingChunkIndices: [0, 1] }],
      },
    },
    { promptTokenCount: 900, candidatesTokenCount: 210 },
  );

  it("offers the Google Search tool and returns the text with deduplicated citations", async () => {
    const { transport, requests } = scripted(ok(grounded));
    const provider = geminiProvider({ transport, apiKey: KEY });

    const result = await searchWeb(provider, { model: "gemini-3.5-flash", query: "Is Example Co hiring?" });

    expect(result).toEqual({
      text: "Example Co is hiring engineers. It is based in Exampletown.",
      citations: [
        { url: "https://redirect.example.test/grounding/AAAA", title: "example.test", quote: "Example Co is hiring engineers." },
        { url: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test", quote: "Example Co is hiring engineers." },
      ],
      usage: { inputTokens: 900, outputTokens: 210 },
      searches: 1,
    });
    expect(bodyOf(requests[0])).toEqual({
      contents: [{ role: "user", parts: [{ text: "Is Example Co hiring?" }] }],
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: 8192 },
    });
  });

  describe("quotes from the grounding supports", () => {
    const sentence = (text: string, indices: number[]) => ({ segment: { startIndex: 0, endIndex: text.length, text }, groundingChunkIndices: indices });
    const searched = async (groundingMetadata: unknown) => {
      const { transport } = scripted(ok(answer([{ text: "Finding: 50-250\nExample Co has about 180 staff." }], { groundingMetadata })));
      return searchWeb(geminiProvider({ transport, apiKey: KEY }), { model: "m", query: "q" });
    };
    const chunks = [
      { web: { uri: "https://redirect.example.test/grounding/AAAA", title: "example.test" } },
      { web: { uri: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test" } },
    ];

    it("sets the segment a source backs as its quote, one for each source the segment names", async () => {
      const result = await searched({ groundingChunks: chunks, groundingSupports: [sentence("Example Co has about 180 staff.", [0, 1])] });
      expect(result.citations).toEqual([
        { url: "https://redirect.example.test/grounding/AAAA", title: "example.test", quote: "Example Co has about 180 staff." },
        { url: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test", quote: "Example Co has about 180 staff." },
      ]);
    });

    it("joins the segments of one source in order, once each, also when the source is listed twice", async () => {
      const result = await searched({
        groundingChunks: [chunks[0], chunks[1], chunks[0]],
        groundingSupports: [sentence("It has two sites.", [0]), sentence("It has two sites.", [2]), sentence("It was founded in Exampletown.", [2]), sentence("Only the other source says this.", [1])],
      });
      expect(result.citations).toEqual([
        { url: "https://redirect.example.test/grounding/AAAA", title: "example.test", quote: "It has two sites. It was founded in Exampletown." },
        { url: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test", quote: "Only the other source says this." },
      ]);
    });

    it("keeps a source no segment links to, without a quote", async () => {
      const result = await searched({ groundingChunks: chunks, groundingSupports: [sentence("Example Co has about 180 staff.", [1])] });
      expect(result.citations).toEqual([
        { url: "https://redirect.example.test/grounding/AAAA", title: "example.test" },
        { url: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test", quote: "Example Co has about 180 staff." },
      ]);
    });

    it("ignores supports that are malformed, empty, or point to no source", async () => {
      const result = await searched({
        groundingChunks: chunks,
        groundingSupports: [
          "text",
          { groundingChunkIndices: [0] },
          { segment: { text: "   " }, groundingChunkIndices: [0] },
          { segment: { text: 5 }, groundingChunkIndices: [0] },
          { segment: { text: "Points nowhere." }, groundingChunkIndices: [7, -1, 0.5, "0"] },
          { segment: { text: "No indices." } },
        ],
      });
      expect(result.citations).toEqual([
        { url: "https://redirect.example.test/grounding/AAAA", title: "example.test" },
        { url: "https://redirect.example.test/grounding/BBBB", title: "jobs.example.test" },
      ]);
    });

    it("returns no citation when there are supports but no sources", async () => {
      expect((await searched({ groundingSupports: [sentence("Example Co has about 180 staff.", [0])] })).citations).toEqual([]);
    });
  });

  it("reports how many queries the model ran, none when the answer names none", async () => {
    const queries = answer([{ text: "Found." }], { groundingMetadata: { webSearchQueries: ["a", "b", "c"] } });
    const { transport } = scripted(ok(queries), ok(answer([{ text: "No search was needed." }])));
    const provider = geminiProvider({ transport, apiKey: KEY });
    expect((await searchWeb(provider, { model: "m", query: "q" })).searches).toBe(3);
    expect((await searchWeb(provider, { model: "m", query: "q" })).searches).toBe(0);
  });

  it("returns no citations when the answer was not grounded", async () => {
    const { transport } = scripted(ok(answer([{ text: "No search was needed." }])));
    expect((await searchWeb(geminiProvider({ transport, apiKey: KEY }), { model: "m", query: "q" })).citations).toEqual([]);
  });
});

describe("errors", () => {
  async function failureFor(response: TransportResponse | JobRadarError): Promise<{ code: string; message: string }> {
    const provider = geminiProvider({ transport: scripted(response).transport, apiKey: KEY });
    try {
      await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON });
    } catch (error) {
      if (error instanceof JobRadarError) return { code: error.code, message: error.message };
    }
    throw new Error("expected a JobRadarError");
  }

  it("maps statuses to the typed errors", async () => {
    expect((await failureFor(failed(401))).code).toBe("UNAUTHORIZED");
    expect((await failureFor(failed(403))).code).toBe("UNAUTHORIZED");
    expect((await failureFor(failed(429))).code).toBe("RATE_LIMITED");
    expect((await failureFor(failed(500))).code).toBe("NETWORK");
    expect((await failureFor(failed(503))).code).toBe("NETWORK");
    expect((await failureFor(failed(404))).code).toBe("UNEXPECTED_RESPONSE");
  });

  it("tells an invalid key (HTTP 400, API_KEY_INVALID) from an unknown model and from other 400 answers", async () => {
    const invalidKey = await failureFor(INVALID_KEY);
    expect(invalidKey.code).toBe("UNAUTHORIZED");
    const unknownModel = await failureFor(UNKNOWN_MODEL);
    expect(unknownModel.code).toBe("UNEXPECTED_RESPONSE");
    expect(unknownModel.message).toContain("model");
    expect(unknownModel.code).not.toBe(invalidKey.code);
    // A 400 about the request itself, or one whose body cannot be read, is not a key problem.
    const malformed = await failureFor(failedWith(400, { message: "Invalid JSON payload received.", status: "INVALID_ARGUMENT" }));
    expect(malformed.code).toBe("UNEXPECTED_RESPONSE");
    expect((await failureFor(failed(400))).code).toBe("UNEXPECTED_RESPONSE");
    expect((await failureFor({ status: 400, text: "<html>", headers: {}, bytes: 6 })).code).toBe("UNEXPECTED_RESPONSE");
  });

  it("maps a 400 for a precondition (billing, region) to UNAUTHORIZED, and a model that is gone as a 400 to the model error", async () => {
    const billing = await failureFor(failedWith(400, { message: "Billing is required for this model.", status: "FAILED_PRECONDITION" }));
    expect(billing.code).toBe("UNAUTHORIZED");
    const gone = await failureFor(failedWith(400, { message: "models/retired-model is not supported.", status: "INVALID_ARGUMENT", reason: "MODEL_NOT_FOUND" }));
    expect(gone.code).toBe("UNEXPECTED_RESPONSE");
    expect(gone.message).toContain("model");
  });

  it("asks the transport for the body of an error answer, and never puts that body into the message", async () => {
    const secret = `${KEY}-and-a-prompt-snippet`;
    const { transport, requests } = scripted(failedWith(400, { message: `Bad request: ${secret}`, status: "INVALID_ARGUMENT" }));
    const error = await generateStructured(geminiProvider({ transport, apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON }).catch((caught: unknown) => caught);
    expect(requests[0]?.errorBody).toBe(true);
    expect((error as JobRadarError).message).not.toContain(KEY);
    expect((error as JobRadarError).message).not.toContain("prompt-snippet");
  });

  it("passes a transport failure on as NETWORK", async () => {
    expect((await failureFor(new JobRadarError("NETWORK", "Could not reach the host"))).code).toBe("NETWORK");
    const provider = geminiProvider({
      transport: async () => {
        throw new TypeError("Failed to fetch");
      },
      apiKey: KEY,
    });
    await expect(generateStructured(provider, { model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "NETWORK" });
  });
});

describe("the key", () => {
  it("is not in the URL of any operation, although Gemini would take it as a query parameter", async () => {
    const { transport, requests } = scripted(
      ok(answer([{ text: "{}" }])),
      ok({ embeddings: [{ values: [1] }] }),
      ok(answer([{ text: "found" }])),
    );
    const provider = geminiProvider({ transport, apiKey: KEY });
    await generateStructured(provider, { model: "gemini-3.5-flash", prompt: "p", schema: { type: "object" } });
    await embed(provider, { model: "gemini-embedding-2", texts: ["a"] });
    await searchWeb(provider, { model: "gemini-3.5-flash", query: "q" });

    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.url).not.toContain(KEY);
      expect(request.url).not.toMatch(/[?&]key=/);
      expect(new URL(request.url).search).toBe("");
      expect(request.body).not.toContain(KEY);
      expect(request.headers["x-goog-api-key"]).toBe(KEY);
    }
  });

  it("is not in any error message, even if the transport's error holds it plain or URL-encoded", async () => {
    const key = "invented key/with+chars";
    const leaks = [`Could not reach host with ${key}`, `GET https://host.test/?key=${encodeURIComponent(key)} failed`];
    for (const leak of leaks) {
      const provider = geminiProvider({ transport: scripted(new JobRadarError("NETWORK", leak)).transport, apiKey: key });
      const error = await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(JobRadarError);
      expect((error as JobRadarError).message).not.toContain(key);
      expect((error as JobRadarError).message).not.toContain(encodeURIComponent(key));
    }
    const thrown = geminiProvider({
      transport: async () => {
        throw new TypeError(`fetch failed for ${key}`);
      },
      apiKey: key,
    });
    const error = await embed(thrown, { model: "m", texts: ["a"] }).catch((caught: unknown) => caught);
    expect((error as JobRadarError).message).not.toContain(key);
    for (const status of [400, 401, 403, 429, 500, 404]) {
      const failure = await geminiProvider({ transport: scripted(failed(status)).transport, apiKey: key }).searchWeb?.({ model: "m", query: "q" }).catch((caught: unknown) => caught);
      expect((failure as JobRadarError).message).not.toContain(key);
    }
  });
});

describe("the key in messages of every kind", () => {
  it("is scrubbed from all errors of all operations, not only from the transport's", async () => {
    const key = "invented-key-in-a-reply";
    const leaky = ok(answer([], { finishReason: `UNLISTED_${key}` }, USAGE));
    const blocked = ok({ promptFeedback: { blockReason: `REASON_${key}` } });
    const provider = (answer: TransportResponse) => geminiProvider({ transport: scripted(answer).transport, apiKey: key });
    for (const run of [
      () => generateStructured(provider(blocked), { model: "m", prompt: "p", schema: PERSON }),
      () => generateStructured(provider(leaky), { model: "m", prompt: "p", schema: PERSON }),
      () => searchWeb(provider(blocked), { model: "m", query: "q" }),
    ]) {
      const error = await run().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(JobRadarError);
      expect((error as JobRadarError).message).not.toContain(key);
    }
  });
});

describe("telemetry", () => {
  it("keeps the key, the prompt and the answer out of the call record", async () => {
    const { transport } = scripted(ok(answer([{ text: '{"name":"Alex Example","years":7}' }])), failed(403), ok({ embeddings: [{ values: [1] }] }));
    const records: AiCallRecord[] = [];
    const provider = instrumentAiProvider(geminiProvider({ transport, apiKey: KEY }), { record: (call) => records.push(call) });

    await generateStructured(provider, { model: "gemini-3.5-flash", prompt: "Extract Alex Example", schema: PERSON });
    await generateStructured(provider, { model: "gemini-3.5-flash", prompt: "Extract Alex Example", schema: PERSON }).catch(() => undefined);
    await embed(provider, { model: "gemini-embedding-2", texts: ["Alex Example"] });

    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({ provider: "gemini", operation: "structured", model: "gemini-3.5-flash", usage: { inputTokens: 120, outputTokens: 30 } });
    expect(records[1]).toMatchObject({ failure: "UNAUTHORIZED" });
    expect(records[2]).toMatchObject({ provider: "gemini", operation: "embeddings", model: "gemini-embedding-2" });
    const serialized = JSON.stringify(records);
    expect(serialized).not.toContain(KEY);
    expect(serialized).not.toContain("Alex Example");
  });
});
