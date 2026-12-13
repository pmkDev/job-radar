import { JobRadarError, OLLAMA_REQUEST_TIMEOUT_MS, OPENAI_PINNED_MODEL, type AiCallRecord, type Transport, type TransportRequest } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { aiCapabilitiesOf, aiKeyTester, aiTestModelOf, AI_KEY_VARS, splitStoredKeys, storedKeysOf } from "../src/ai-keys.js";

const AI_KEY = "placeholder-ai-key";
const SOURCE_KEY = "placeholder-source-key";

function answering(status: number, text = ""): { transport: Transport; requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    requests,
    transport: async (request) => {
      requests.push(request);
      return { status, text, headers: {}, bytes: text.length };
    },
  };
}

const OK_BODY = JSON.stringify({ content: [{ type: "text", text: '{"ok":true}' }], usage: { input_tokens: 10, output_tokens: 4 } });

describe("AI keys in the key entry", () => {
  it("splits the stored keys into source keys and remembered AI keys", () => {
    const { sourceKeys, ai } = splitStoredKeys({ JOB_RADAR_BA_API_KEY: SOURCE_KEY, [AI_KEY_VARS.anthropic]: AI_KEY });
    expect(sourceKeys).toEqual({ JOB_RADAR_BA_API_KEY: SOURCE_KEY });
    expect(ai.keys).toEqual({ anthropic: AI_KEY });
    expect([...ai.remembered]).toEqual(["anthropic"]);
  });

  it("writes an AI key only for a remembered provider", () => {
    const keys = { anthropic: AI_KEY };
    expect(storedKeysOf({ A: SOURCE_KEY }, { keys, remembered: new Set() })).toEqual({ A: SOURCE_KEY });
    expect(storedKeysOf({ A: SOURCE_KEY }, { keys, remembered: new Set(["anthropic"]) })).toEqual({ A: SOURCE_KEY, [AI_KEY_VARS.anthropic]: AI_KEY });
  });
});

describe("AI key test", () => {
  it("is working after one small request, with the key only in the header", async () => {
    const { transport, requests } = answering(200, OK_BODY);
    expect(await aiKeyTester(transport)("anthropic", AI_KEY)).toEqual({ result: "working" });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers["x-api-key"]).toBe(AI_KEY);
    expect(requests[0]?.body).not.toContain(AI_KEY);
    expect(JSON.parse(requests[0]?.body ?? "{}").max_tokens).toBeLessThanOrEqual(64);
  });

  it("reports the call to the telemetry sink and still counts an answer that does not follow the schema as a working key", async () => {
    const records: AiCallRecord[] = [];
    const prose = JSON.stringify({ content: [{ type: "text", text: "Sure, happy to help." }], usage: { input_tokens: 10, output_tokens: 4 } });
    const { transport, requests } = answering(200, prose);

    expect(await aiKeyTester(transport, false, { record: (call) => records.push(call) })("anthropic", AI_KEY)).toEqual({ result: "working" });

    expect(requests).toHaveLength(2);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "anthropic", schemaFailures: 2, retries: 1, failure: "INVALID_MODEL_OUTPUT" });
    expect(JSON.stringify(records)).not.toContain(AI_KEY);
  });

  it("reports a failed key test to the telemetry sink with the error's code", async () => {
    const records: AiCallRecord[] = [];
    const result = await aiKeyTester(answering(401).transport, false, { record: (call) => records.push(call) })("anthropic", AI_KEY);

    expect(result).toEqual({ result: "failed", reason: "rejected" });
    expect(records).toMatchObject([{ failure: "UNAUTHORIZED" }]);
  });

  it.each([
    [401, "rejected"],
    [429, "rate-limited"],
    [503, "network"],
    [400, "other"],
  ])("fails with a reason for HTTP %i", async (status, reason) => {
    const result = await aiKeyTester(answering(status).transport)("anthropic", AI_KEY);
    expect(result).toEqual({ result: "failed", reason });
  });

  it("reports an unreachable provider without the key, even if the transport's error holds it", async () => {
    const transport: Transport = async () => {
      throw new JobRadarError("NETWORK", `Could not reach host with ${AI_KEY}`);
    };
    const result = await aiKeyTester(transport)("anthropic", AI_KEY);
    expect(result).toEqual({ result: "failed", reason: "network" });
    expect(JSON.stringify(result)).not.toContain(AI_KEY);
  });
});

const GEMINI_OK_BODY = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 } });

describe("Gemini key in the key entry", () => {
  it("is split from the source keys and written only for a remembered provider, under its own name", () => {
    expect(AI_KEY_VARS.gemini).toBe("JOB_RADAR_GEMINI_API_KEY");
    const { sourceKeys, ai } = splitStoredKeys({ JOB_RADAR_BA_API_KEY: SOURCE_KEY, [AI_KEY_VARS.gemini]: AI_KEY });
    expect(sourceKeys).toEqual({ JOB_RADAR_BA_API_KEY: SOURCE_KEY });
    expect(ai.keys).toEqual({ gemini: AI_KEY });
    expect([...ai.remembered]).toEqual(["gemini"]);
    expect(storedKeysOf({}, { keys: { gemini: AI_KEY }, remembered: new Set() })).toEqual({});
    expect(storedKeysOf({}, { keys: { gemini: AI_KEY }, remembered: new Set(["gemini"]) })).toEqual({ [AI_KEY_VARS.gemini]: AI_KEY });
  });
});

describe("Gemini key test", () => {
  it("is working after one small request to the pinned model of the reranking task, with the key only in the header", async () => {
    const { transport, requests } = answering(200, GEMINI_OK_BODY);
    expect(await aiKeyTester(transport)("gemini", AI_KEY)).toEqual({ result: "working" });
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent");
    expect(request?.headers["x-goog-api-key"]).toBe(AI_KEY);
    expect(request?.url).not.toContain(AI_KEY);
    expect(request?.body).not.toContain(AI_KEY);
    expect(JSON.parse(request?.body ?? "{}").generationConfig.maxOutputTokens).toBeLessThanOrEqual(512);
  });

  it("tells an invalid key from a retired model: both are HTTP 400 or 404 at Gemini, but only one is the key's fault", async () => {
    const invalidKey = JSON.stringify({ error: { code: 400, message: "API key not valid.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } });
    const retiredModel = JSON.stringify({ error: { code: 404, message: "models/x is not found.", status: "NOT_FOUND" } });
    const malformed = JSON.stringify({ error: { code: 400, message: "Invalid JSON payload.", status: "INVALID_ARGUMENT" } });
    expect(await aiKeyTester(answering(400, invalidKey).transport)("gemini", AI_KEY)).toEqual({ result: "failed", reason: "rejected" });
    expect(await aiKeyTester(answering(404, retiredModel).transport)("gemini", AI_KEY)).toEqual({ result: "failed", reason: "model-missing" });
    expect(await aiKeyTester(answering(400, malformed).transport)("gemini", AI_KEY)).toEqual({ result: "failed", reason: "other" });
  });

  it.each([
    [400, "other"],
    [403, "rejected"],
    [429, "rate-limited"],
    [503, "network"],
    [404, "model-missing"],
  ])("fails with a reason for HTTP %i", async (status, reason) => {
    expect(await aiKeyTester(answering(status).transport)("gemini", AI_KEY)).toEqual({ result: "failed", reason });
  });

  it("reports an unreachable provider without the key, even if the transport's error holds the URL with it", async () => {
    const transport: Transport = async () => {
      throw new JobRadarError("NETWORK", `GET https://host.test/?key=${AI_KEY} failed`);
    };
    const result = await aiKeyTester(transport)("gemini", AI_KEY);
    expect(result).toEqual({ result: "failed", reason: "network" });
    expect(JSON.stringify(result)).not.toContain(AI_KEY);
  });
});

describe("AI capabilities", () => {
  it("come from the adapter: Gemini has all four", () => {
    expect(aiCapabilitiesOf("gemini")).toEqual({ structuredOutput: true, pdfInput: true, embeddings: true, webSearch: true });
  });

  it("come from the adapter: Anthropic has no embeddings", () => {
    expect(aiCapabilitiesOf("anthropic")).toEqual({ structuredOutput: true, pdfInput: true, embeddings: false, webSearch: true });
  });
});

describe("AI key test for OpenAI and Ollama", () => {
  const CHAT_BODY = JSON.stringify({ choices: [{ message: { role: "assistant", content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 4 } });

  it("tests OpenAI with the key as bearer token, one small request to its own endpoint", async () => {
    const { transport, requests } = answering(200, CHAT_BODY);
    expect(await aiKeyTester(transport)("openai", AI_KEY)).toEqual({ result: "working" });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(requests[0]?.headers.authorization).toBe(`Bearer ${AI_KEY}`);
    expect(requests[0]?.body).not.toContain(AI_KEY);
    expect(JSON.parse(requests[0]?.body ?? "{}").max_completion_tokens).toBeLessThanOrEqual(512);
  });

  it("tests Ollama without a key, with the model of its own preset", async () => {
    const { transport, requests } = answering(200, CHAT_BODY);
    expect(await aiKeyTester(transport)("ollama", "")).toEqual({ result: "working" });
    expect(requests[0]?.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(requests[0]?.headers).not.toHaveProperty("authorization");
    expect(JSON.parse(requests[0]?.body ?? "{}").model).toBe("qwen3:14b");
  });

  it("does not pass OpenAI without a key, and sends nothing", async () => {
    const { transport, requests } = answering(200, CHAT_BODY);
    expect(await aiKeyTester(transport)("openai", "")).toEqual({ result: "failed", reason: "rejected" });
    expect(requests).toHaveLength(0);
  });

  it("reports a rejected key and a reached rate limit", async () => {
    expect(await aiKeyTester(answering(401).transport)("openai", AI_KEY)).toEqual({ result: "failed", reason: "rejected" });
    expect(await aiKeyTester(answering(429).transport)("openai", AI_KEY)).toEqual({ result: "failed", reason: "rate-limited" });
  });

  it("reports a failed connection to Ollama, and Ollama's 403, as an origin or permission problem", async () => {
    const refused: Transport = async () => {
      throw new JobRadarError("NETWORK", "Failed to fetch");
    };
    expect(await aiKeyTester(refused)("ollama", "")).toEqual({ result: "failed", reason: "ollama-unreachable" });
    expect(await aiKeyTester(answering(403).transport)("ollama", "")).toEqual({ result: "failed", reason: "ollama-unreachable" });
    expect(await aiKeyTester(answering(403).transport)("ollama", AI_KEY)).toEqual({ result: "failed", reason: "ollama-refused" });
    expect(await aiKeyTester(refused)("openai", AI_KEY)).toEqual({ result: "failed", reason: "network" });
  });

  it("reports a missing model as its own reason, for Ollama, OpenAI and Gemini", async () => {
    const ollama = JSON.stringify({ error: 'model "placeholder-model" not found, try pulling it first' });
    const openai = JSON.stringify({ error: { code: "model_not_found", message: "The model does not exist." } });
    const gemini = JSON.stringify({ error: { code: 404, message: "models/placeholder is not found.", status: "NOT_FOUND" } });
    expect(await aiKeyTester(answering(404, ollama).transport)("ollama", "")).toEqual({ result: "failed", reason: "model-missing" });
    expect(await aiKeyTester(answering(404, openai).transport)("openai", AI_KEY)).toEqual({ result: "failed", reason: "model-missing" });
    expect(await aiKeyTester(answering(404, gemini).transport)("gemini", AI_KEY)).toEqual({ result: "failed", reason: "model-missing" });
  });

  it("reports a 404 that does not name a model as a wrong endpoint", async () => {
    expect(await aiKeyTester(answering(404, "404 page not found").transport)("ollama", "")).toEqual({ result: "failed", reason: "endpoint-not-found" });
    expect(await aiKeyTester(answering(404).transport)("openai", AI_KEY)).toEqual({ result: "failed", reason: "endpoint-not-found" });
  });

  it("tests OpenAI with the pinned model", async () => {
    const { transport, requests } = answering(200, CHAT_BODY);
    await aiKeyTester(transport)("openai", AI_KEY);
    expect(JSON.parse(requests[0]?.body ?? "{}").model).toBe(OPENAI_PINNED_MODEL);
    expect(aiTestModelOf("openai")).toBe(OPENAI_PINNED_MODEL);
  });

  it("gives the Ollama key test a timeout that fits a cold start, and a fake transport sees it", async () => {
    const { transport, requests } = answering(200, CHAT_BODY);
    await aiKeyTester(transport)("ollama", "");
    expect(requests[0]?.timeoutMs).toBe(OLLAMA_REQUEST_TIMEOUT_MS);
  });

  it("uses a custom endpoint only where it is allowed", async () => {
    const hosted = answering(200, CHAT_BODY);
    expect(await aiKeyTester(hosted.transport)("ollama", "", "http://localhost:1234/v1")).toEqual({ result: "failed", reason: "other" });
    expect(hosted.requests).toHaveLength(0);

    const local = answering(200, CHAT_BODY);
    expect(await aiKeyTester(local.transport, true)("ollama", "", "http://localhost:1234/v1")).toEqual({ result: "working" });
    expect(local.requests[0]?.url).toBe("http://localhost:1234/v1/chat/completions");
  });

  it("declares what the adapters declare: no PDF input, no web search", () => {
    for (const provider of ["openai", "ollama"] as const) {
      expect(aiCapabilitiesOf(provider)).toEqual({ structuredOutput: true, pdfInput: false, embeddings: true, webSearch: false });
    }
  });

  it("keeps the keys of all four providers apart in the key entry", () => {
    const stored = { [AI_KEY_VARS.openai]: AI_KEY, [AI_KEY_VARS.ollama]: `${AI_KEY}-2` };
    const { sourceKeys, ai } = splitStoredKeys(stored);
    expect(sourceKeys).toEqual({});
    expect(ai.keys).toEqual({ openai: AI_KEY, ollama: `${AI_KEY}-2` });
  });
});
