import { describe, expect, it } from "vitest";
import {
  checkAiEndpoint,
  aiEndpointOrigins,
  parseAiEndpointList,
  embed,
  generateStructured,
  instrumentAiProvider,
  isThisMachine,
  JobRadarError,
  OLLAMA_ENDPOINT,
  OLLAMA_REQUEST_TIMEOUT_MS,
  openAiCompatibleProvider,
  OPENAI_ENDPOINT,
  searchWeb,
  type AiCallRecord,
  type JsonSchema,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "@job-radar/core";

// The key is invented; it only has to be recognisable in outputs.
const KEY = "invented-openai-test-key";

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
function scripted(...answers: (TransportResponse | JobRadarError | TypeError)[]): Recording {
  const requests: TransportRequest[] = [];
  const queue = [...answers];
  const transport: Transport = async (request) => {
    requests.push(request);
    const answer = queue.shift();
    if (!answer) throw new Error("no scripted answer left");
    if (answer instanceof Error) throw answer;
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

function failedWith(status: number, text: string): TransportResponse {
  return { status, text, headers: {}, bytes: text.length };
}

function bodyOf(request: TransportRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.body ?? "{}") as Record<string, unknown>;
}

// Recorded in the shape of each service's answer, with invented content.
function openAiAnswer(content: string | null, extra: { refusal?: string; finish?: string } = {}) {
  return {
    id: "chatcmpl-invented-1",
    object: "chat.completion",
    created: 1_700_000_000,
    model: "gpt-invented-2026-01-01",
    choices: [{ index: 0, message: { role: "assistant", content, refusal: extra.refusal ?? null }, finish_reason: extra.finish ?? "stop" }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_tokens_details: { cached_tokens: 0 } },
  };
}

function ollamaAnswer(content: string) {
  return {
    id: "chatcmpl-invented-2",
    object: "chat.completion",
    created: 1_700_000_001,
    model: "qwen3:14b",
    system_fingerprint: "fp_ollama",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 },
  };
}

describe("capabilities", () => {
  it.each(["openai", "ollama"] as const)("declares structured output and embeddings, no PDF input and no search (%s)", (flavor) => {
    const provider = openAiCompatibleProvider({ transport: scripted().transport, flavor, apiKey: KEY });
    expect(provider.id).toBe(flavor);
    expect(provider.capabilities).toEqual({ structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false });
  });

  it("fails before any request when a PDF or a search is asked for", async () => {
    const { transport, requests } = scripted();
    const provider = openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY });
    await expect(
      generateStructured(provider, { model: "m", prompt: "p", schema: PERSON, document: { mediaType: "application/pdf", base64: "JVBERi0xLjQK" } }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    await expect(searchWeb(provider, { model: "m", query: "q" })).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    expect(requests).toHaveLength(0);
  });
});

describe("structured generation against an OpenAI-shaped endpoint", () => {
  it("sends the key as bearer token and the schema, and returns the validated answer", async () => {
    const { transport, requests } = scripted(ok(openAiAnswer('{"name":"Alex Example","years":7}')));
    const provider = openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY });

    const result = await generateStructured(provider, { model: "gpt-invented-2026-01-01", prompt: "Extract the person", schema: PERSON });

    expect(result).toEqual({ value: { name: "Alex Example", years: 7 }, repaired: false });
    const [request] = requests;
    expect(request).toMatchObject({
      url: `${OPENAI_ENDPOINT}/chat/completions`,
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    });
    expect(Object.keys(request?.headers ?? {}).sort()).toEqual(["authorization", "content-type"]);
    expect(bodyOf(request)).toEqual({
      model: "gpt-invented-2026-01-01",
      messages: [{ role: "user", content: "Extract the person" }],
      response_format: { type: "json_schema", json_schema: { name: "answer", schema: PERSON } },
      max_completion_tokens: 8192,
    });
  });

  it("sends the cache prefix ahead of the prompt in the same message, so that automatic prefix caching can reuse it", async () => {
    const { transport, requests } = scripted(ok(openAiAnswer("{}")));
    await openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY }).generateStructured?.({ model: "m", cachePrefix: "Instructions and profile", prompt: "The postings", schema: { type: "object" } });
    expect((bodyOf(requests[0]).messages as unknown[])).toEqual([{ role: "user", content: "Instructions and profile\n\nThe postings" }]);
  });

  it("reports the token usage", async () => {
    const { transport } = scripted(ok(openAiAnswer("{}")));
    const result = await openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(result).toEqual({ text: "{}", usage: { inputTokens: 120, outputTokens: 30 } });
  });

  it("uses the answer limit it was given", async () => {
    const { transport, requests } = scripted(ok(openAiAnswer("{}")));
    await openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY, maxTokens: 64 }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(bodyOf(requests[0]).max_completion_tokens).toBe(64);
  });

  it("repairs an answer that does not follow the schema with one more request", async () => {
    const { transport, requests } = scripted(ok(openAiAnswer('{"name":"Alex Example"}')), ok(openAiAnswer('{"name":"Alex Example","years":2}')));
    const result = await generateStructured(openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY }), { model: "m", prompt: "p", schema: PERSON });
    expect(result).toEqual({ value: { name: "Alex Example", years: 2 }, repaired: true });
    expect(requests).toHaveLength(2);
  });

  it("fails with INVALID_MODEL_OUTPUT when the model refuses or the content is filtered", async () => {
    const { transport } = scripted(ok(openAiAnswer(null, { refusal: "I cannot help with that." })), ok(openAiAnswer(null, { finish: "content_filter" })));
    const provider = openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY });
    const ask = () => provider.generateStructured?.({ model: "m", prompt: "p", schema: PERSON });
    await expect(ask()).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(ask()).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("fails with UNEXPECTED_RESPONSE for an answer without text or without choices", async () => {
    const { transport } = scripted(ok(openAiAnswer("", { finish: "length" })), ok({ choices: [] }), { status: 200, text: "<html>", headers: {}, bytes: 6 });
    const provider = openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY });
    const ask = () => provider.generateStructured?.({ model: "m", prompt: "p", schema: PERSON });
    await expect(ask()).rejects.toThrow(/finish reason length/);
    await expect(ask()).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await expect(ask()).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("structured generation against an Ollama-shaped endpoint", () => {
  it("sends no key header without a key, to the local endpoint, with the token limit Ollama knows", async () => {
    const { transport, requests } = scripted(ok(ollamaAnswer('{"name":"Alex Example","years":4}')));
    const provider = openAiCompatibleProvider({ transport, flavor: "ollama" });

    const result = await generateStructured(provider, { model: "qwen3:14b", prompt: "Extract the person", schema: PERSON });

    expect(result.value).toEqual({ name: "Alex Example", years: 4 });
    expect(requests[0]).toMatchObject({ url: "http://localhost:11434/v1/chat/completions", method: "POST", headers: { "content-type": "application/json" } });
    expect(Object.keys(requests[0]?.headers ?? {})).toEqual(["content-type"]);
    expect(bodyOf(requests[0])).toMatchObject({ model: "qwen3:14b", max_tokens: 8192 });
    expect(bodyOf(requests[0])).not.toHaveProperty("max_completion_tokens");
  });

  it("sends a key when there is one", async () => {
    const { transport, requests } = scripted(ok(ollamaAnswer("{}")));
    await openAiCompatibleProvider({ transport, flavor: "ollama", apiKey: KEY }).generateStructured?.({ model: "qwen3:14b", prompt: "p", schema: { type: "object" } });
    expect(requests[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("reports the token usage of an answer", async () => {
    const { transport } = scripted(ok(ollamaAnswer("{}")));
    const result = await openAiCompatibleProvider({ transport, flavor: "ollama" }).generateStructured?.({ model: "qwen3:14b", prompt: "p", schema: { type: "object" } });
    expect(result?.usage).toEqual({ inputTokens: 80, outputTokens: 20 });
  });
});

describe("embeddings", () => {
  const embeddingsAnswer = (vectors: number[][], indexes = vectors.map((_, index) => index)) => ({
    object: "list",
    data: vectors.map((embedding, position) => ({ object: "embedding", index: indexes[position], embedding })),
    model: "invented-embedding",
    usage: { prompt_tokens: 12, total_tokens: 12 },
  });

  it.each([
    ["openai", OPENAI_ENDPOINT],
    ["ollama", OLLAMA_ENDPOINT],
  ] as const)("returns one vector per text in the order of the texts (%s)", async (flavor, endpoint) => {
    // The answer lists the second text first; its index puts it back.
    const { transport, requests } = scripted(ok(embeddingsAnswer([[0.3, 0.4], [0.1, 0.2]], [1, 0])));
    const provider = openAiCompatibleProvider({ transport, flavor, apiKey: KEY });

    const result = await embed(provider, { model: "invented-embedding", texts: ["first", "second"] });

    expect(result).toEqual({ vectors: [[0.1, 0.2], [0.3, 0.4]], usage: { inputTokens: 12, outputTokens: 0 } });
    expect(requests[0]?.url).toBe(`${endpoint}/embeddings`);
    expect(bodyOf(requests[0])).toEqual({ model: "invented-embedding", input: ["first", "second"] });
  });

  it("splits a long list into batches of 100 and adds up the usage", async () => {
    const texts = Array.from({ length: 150 }, (_, index) => `text ${index}`);
    const { transport, requests } = scripted(
      ok(embeddingsAnswer(texts.slice(0, 100).map(() => [1, 2]))),
      ok(embeddingsAnswer(texts.slice(100).map(() => [3, 4]))),
    );
    const result = await embed(openAiCompatibleProvider({ transport, flavor: "ollama" }), { model: "nomic-embed-text:v1.5", texts });
    expect(requests.map((request) => (bodyOf(request).input as string[]).length)).toEqual([100, 50]);
    expect(result.vectors).toHaveLength(150);
    expect(result.usage).toEqual({ inputTokens: 24, outputTokens: 0 });
  });

  it("fails with UNEXPECTED_RESPONSE for a wrong count or a vector without numbers", async () => {
    const { transport } = scripted(ok(embeddingsAnswer([[1, 2]])), ok({ data: [{ index: 0, embedding: ["x"] }] }));
    const provider = openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY });
    await expect(provider.embed?.({ model: "m", texts: ["a", "b"] })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await expect(provider.embed?.({ model: "m", texts: ["a"] })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("request timeout", () => {
  const request = async (flavor: "openai" | "ollama", timeoutMs?: number) => {
    const { transport, requests } = scripted(ok({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }] }));
    await openAiCompatibleProvider({ transport, flavor, apiKey: KEY, ...(timeoutMs === undefined ? {} : { timeoutMs }) }).generateStructured?.({ model: "m", prompt: "p", schema: PERSON });
    return requests[0];
  };

  it("gives Ollama a timeout that fits loading the model on the first call, longer than the transport's 15 s", async () => {
    const sent = await request("ollama");
    expect(sent?.timeoutMs).toBe(OLLAMA_REQUEST_TIMEOUT_MS);
    expect(OLLAMA_REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });

  it("leaves OpenAI on the transport's own timeout, and lets the caller set one", async () => {
    expect((await request("openai"))?.timeoutMs).toBeUndefined();
    expect((await request("openai", 5000))?.timeoutMs).toBe(5000);
    expect((await request("ollama", 5000))?.timeoutMs).toBe(5000);
  });
});

describe("error mapping", () => {
  const ask = async (flavor: "openai" | "ollama", response: TransportResponse | JobRadarError | TypeError, model = "m") =>
    openAiCompatibleProvider({ transport: scripted(response).transport, flavor, apiKey: KEY }).generateStructured?.({ model, prompt: "p", schema: PERSON });

  it.each([
    [401, "UNAUTHORIZED"],
    [403, "UNAUTHORIZED"],
    [429, "RATE_LIMITED"],
    [500, "NETWORK"],
    [503, "NETWORK"],
    [418, "UNEXPECTED_RESPONSE"],
  ] as const)("maps HTTP %i from OpenAI to %s", async (status, code) => {
    await expect(ask("openai", failed(status))).rejects.toMatchObject({ code });
  });

  it("maps a 404 that names the model to MODEL_NOT_FOUND, and tells Ollama's user to pull it", async () => {
    const ollamaBody = JSON.stringify({ error: 'model "qwen3:14b" not found, try pulling it first' });
    await expect(ask("ollama", failedWith(404, ollamaBody), "qwen3:14b")).rejects.toMatchObject({ code: "MODEL_NOT_FOUND", message: expect.stringContaining("ollama pull qwen3:14b") });
    const openAiBody = JSON.stringify({ error: { code: "model_not_found", message: "The model `gpt-invented` does not exist or you do not have access to it." } });
    await expect(ask("openai", failedWith(404, openAiBody), "gpt-invented")).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
  });

  it("maps a 404 from a wrong path or host to ENDPOINT_NOT_FOUND, without a hint to pull a model", async () => {
    for (const text of ["404 page not found", "", "<html>Not Found</html>", JSON.stringify({ error: { message: "Invalid URL (POST /v1/chat/completionz)" } })]) {
      const error = (await ask("ollama", failedWith(404, text), "qwen3:14b").catch((caught: unknown) => caught)) as Error;
      expect(error).toMatchObject({ code: "ENDPOINT_NOT_FOUND" });
      expect(error.message).not.toContain("ollama pull");
    }
    await expect(ask("openai", failed(404))).rejects.toMatchObject({ code: "ENDPOINT_NOT_FOUND" });
  });

  it("asks for the body of an error answer", async () => {
    const recording = scripted(failed(404));
    await openAiCompatibleProvider({ transport: recording.transport, flavor: "ollama" }).generateStructured?.({ model: "m", prompt: "p", schema: PERSON }).catch(() => undefined);
    expect(recording.requests[0]?.errorBody).toBe(true);
  });

  it("reports Ollama's 403 to a request with a key as REQUEST_REFUSED, naming the origin and the proxy", async () => {
    const error = (await ask("ollama", failed(403)).catch((caught: unknown) => caught)) as Error;
    expect(error).toMatchObject({ code: "REQUEST_REFUSED" });
    expect(error.message).toMatch(/OLLAMA_ORIGINS.*proxy/);
    expect(error.message).not.toContain(KEY);
  });

  it("reports Ollama's 403 without a key as a connection problem that names only the origin", async () => {
    const error = (await openAiCompatibleProvider({ transport: scripted(failed(403)).transport, flavor: "ollama" })
      .generateStructured?.({ model: "m", prompt: "p", schema: PERSON })
      .catch((caught: unknown) => caught)) as Error;
    expect(error).toMatchObject({ code: "NETWORK" });
    expect(error.message).toContain("OLLAMA_ORIGINS");
    expect(error.message).not.toContain("proxy");
  });

  it("reports a failed connection to Ollama (what a CORS failure looks like in a browser) with the likely causes", async () => {
    const error = await ask("ollama", new TypeError("Failed to fetch")).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "NETWORK" });
    const { message } = error as Error;
    expect(message).toContain("OLLAMA_ORIGINS");
    expect(message).toContain("local network access");
    expect(message).toContain("not be running");
  });

  it("reports a failed connection to OpenAI as NETWORK without the Ollama hints", async () => {
    const error = await ask("openai", new JobRadarError("NETWORK", "timed out")).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "NETWORK" });
    expect((error as Error).message).not.toContain("OLLAMA_ORIGINS");
  });

  it("keeps the code of a transport failure that is not a connection problem, without the Ollama hints", async () => {
    const error = await ask("ollama", new JobRadarError("RESPONSE_TOO_LARGE", "Response is larger than 10 bytes")).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
    expect((error as Error).message).not.toContain("OLLAMA_ORIGINS");
  });

  it("needs a key for OpenAI and sends nothing without one, but not for Ollama", async () => {
    const { transport, requests } = scripted(ok(ollamaAnswer("{}")));
    const openAi = openAiCompatibleProvider({ transport, flavor: "openai" });
    await expect(openAi.generateStructured?.({ model: "m", prompt: "p", schema: PERSON })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(openAi.embed?.({ model: "m", texts: ["a"] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(requests).toHaveLength(0);

    await openAiCompatibleProvider({ transport, flavor: "ollama" }).generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(requests).toHaveLength(1);
  });
});

describe("the key", () => {
  it("never appears in the URL, an error message or the telemetry record", async () => {
    const records: AiCallRecord[] = [];
    const { transport, requests } = scripted(
      ok(openAiAnswer('{"name":"Alex Example","years":1}')),
      new JobRadarError("NETWORK", `failed for Bearer ${KEY} and ${encodeURIComponent(KEY)}`),
    );
    const provider = instrumentAiProvider(openAiCompatibleProvider({ transport, flavor: "openai", apiKey: KEY }), { record: (call) => records.push(call) });

    await generateStructured(provider, { model: "m", prompt: "p", schema: PERSON });
    const error = await provider.generateStructured?.({ model: "m", prompt: "p", schema: PERSON }).catch((caught: unknown) => caught);

    expect(requests[0]?.url).not.toContain(KEY);
    expect(requests[0]?.body).not.toContain(KEY);
    expect((error as Error).message).not.toContain(KEY);
    expect(records.length).toBeGreaterThan(0);
    expect(JSON.stringify(records)).not.toContain(KEY);
  });
});

describe("the endpoint", () => {
  it("is OpenAI's or Ollama's own address by default and can be changed where a custom endpoint is allowed", async () => {
    const { transport, requests } = scripted(ok(ollamaAnswer("{}")));
    const provider = openAiCompatibleProvider({ transport, flavor: "ollama", endpoint: "http://127.0.0.1:1234/v1/", customEndpoint: true });
    await provider.generateStructured?.({ model: "m", prompt: "p", schema: { type: "object" } });
    expect(requests[0]?.url).toBe("http://127.0.0.1:1234/v1/chat/completions");
  });

  it("is rejected when invalid, before any request, with a message", () => {
    const { transport, requests } = scripted();
    const create = (endpoint: string, customEndpoint = true) => () => openAiCompatibleProvider({ transport, flavor: "ollama", endpoint, customEndpoint });
    expect(create("not an address")).toThrow(JobRadarError);
    expect(create("http://example.test/v1")).toThrow(/https/);
    expect(create("ftp://localhost/v1")).toThrow(/http/);
    expect(requests).toHaveLength(0);
  });

  it("is refused when it is not a fixed one and custom endpoints are not allowed", () => {
    const { transport } = scripted();
    expect(() => openAiCompatibleProvider({ transport, flavor: "openai", endpoint: "https://llm.example.test/v1" })).toThrow(/local web app/);
    expect(() => openAiCompatibleProvider({ transport, flavor: "ollama", endpoint: OPENAI_ENDPOINT })).not.toThrow();
  });
});

describe("checking an endpoint", () => {
  const custom = { custom: true };
  const fixed = { custom: false };

  it("accepts Ollama's address with or without the path and OpenAI's own", () => {
    expect(checkAiEndpoint("http://localhost:11434", fixed)).toEqual({ ok: true, endpoint: OLLAMA_ENDPOINT });
    expect(checkAiEndpoint(" http://localhost:11434/v1/ ", fixed)).toEqual({ ok: true, endpoint: OLLAMA_ENDPOINT });
    expect(checkAiEndpoint("https://api.openai.com", fixed)).toEqual({ ok: true, endpoint: OPENAI_ENDPOINT });
  });

  it("accepts another address only where custom endpoints are allowed", () => {
    expect(checkAiEndpoint("http://localhost:1234/v1", custom)).toEqual({ ok: true, endpoint: "http://localhost:1234/v1" });
    expect(checkAiEndpoint("https://llm.example.test/openai/v1", custom)).toEqual({ ok: true, endpoint: "https://llm.example.test/openai/v1" });
    expect(checkAiEndpoint("http://localhost:1234/v1", fixed)).toMatchObject({ ok: false, problem: "not-fixed" });
    expect(checkAiEndpoint("http://127.0.0.1:11434/v1", fixed)).toMatchObject({ ok: false, problem: "not-fixed" });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["localhost:11434", "scheme"],
    ["not an address", "not-a-url"],
    ["ftp://localhost/v1", "scheme"],
    ["http://llm.example.test/v1", "insecure"],
    ["https://user:secret@llm.example.test/v1", "credentials"],
    ["https://llm.example.test/v1?key=abc", "query"],
    ["https://llm.example.test/v1#top", "query"],
  ] as const)("rejects %j as %s with a message", (input, problem) => {
    const check = checkAiEndpoint(input, custom);
    expect(check).toMatchObject({ ok: false, problem });
    expect(check.ok ? "" : check.message).not.toBe("");
  });

  it("never repeats a password from the address in the message", () => {
    const check = checkAiEndpoint("https://user:hunter2@llm.example.test/v1", custom);
    expect(JSON.stringify(check)).not.toContain("hunter2");
  });
});

describe("isThisMachine", () => {
  it.each(["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.1.2.3", "127.255.255.255", "[::1]", "localhost."])("accepts %s", (host) => {
    expect(isThisMachine(host)).toBe(true);
  });

  it.each(["example.com", "notlocalhost", "localhost.example.com", "128.0.0.1", "10.0.0.1", "127.0.0.256", "127.0.0", "127.0.0.1.example.com", "[::2]", ""])("rejects %s", (host) => {
    expect(isThisMachine(host)).toBe(false);
  });

  it("decides the endpoint check for plain http", () => {
    expect(checkAiEndpoint("http://127.0.0.5:8080", { custom: true })).toEqual({ ok: true, endpoint: "http://127.0.0.5:8080/v1" });
    expect(checkAiEndpoint("http://dev.localhost:8080", { custom: true })).toMatchObject({ ok: true });
    expect(checkAiEndpoint("http://128.0.0.5:8080", { custom: true })).toMatchObject({ ok: false, problem: "insecure" });
  });
});

describe("the AI endpoints of a self-hosted build", () => {
  const fixed = { custom: false };
  it("admits a listed endpoint without custom, in its checked form, and still refuses every other", () => {
    const allowed = ["https://llm.example.invalid/v1"];
    expect(checkAiEndpoint("https://llm.example.invalid/v1/", { ...fixed, allowed })).toEqual({ ok: true, endpoint: "https://llm.example.invalid/v1" });
    expect(checkAiEndpoint("https://llm.example.invalid", { ...fixed, allowed })).toEqual({ ok: true, endpoint: "https://llm.example.invalid/v1" });
    expect(checkAiEndpoint("https://other.example.invalid/v1", { ...fixed, allowed })).toMatchObject({ ok: false, problem: "not-fixed" });
    expect(checkAiEndpoint("https://llm.example.invalid/v1", fixed)).toMatchObject({ ok: false, problem: "not-fixed" });
  });

  it("lets the provider use a listed endpoint only when the list is given", () => {
    const options = { transport: async () => ({ status: 200, text: "", headers: {}, bytes: 0 }), flavor: "openai" as const, apiKey: "k", endpoint: "https://llm.example.invalid/v1" };
    expect(() => openAiCompatibleProvider(options)).toThrow(/not usable/);
    expect(() => openAiCompatibleProvider({ ...options, allowedEndpoints: ["https://llm.example.invalid/v1"] })).not.toThrow();
  });

  it("parses the build list: none for nothing, checked forms without repeats, an error for a bad entry", () => {
    expect(parseAiEndpointList(undefined)).toEqual([]);
    expect(parseAiEndpointList(" , ")).toEqual([]);
    expect(parseAiEndpointList("https://a.example.invalid, https://a.example.invalid/v1/ ,http://localhost:8000/v1")).toEqual(["https://a.example.invalid/v1", "http://localhost:8000/v1"]);
    for (const bad of ["http://a.example.invalid/v1", "https://u:p@a.example.invalid", "https://a.example.invalid/v1?x=1", "nonsense"]) {
      expect(() => parseAiEndpointList(`https://ok.example.invalid, ${bad}`), bad).toThrow(/Invalid AI endpoint/);
    }
  });

  it("names the origins a policy needs, leaving out those the fixed policy has", () => {
    expect(aiEndpointOrigins([OPENAI_ENDPOINT, OLLAMA_ENDPOINT, "https://a.example.invalid/v1", "https://a.example.invalid/x"])).toEqual(["https://a.example.invalid"]);
  });
});
