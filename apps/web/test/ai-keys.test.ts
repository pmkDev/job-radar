import { JobRadarError, type Transport, type TransportRequest } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { aiCapabilitiesOf, aiKeyTester, AI_KEY_VARS, splitStoredKeys, storedKeysOf } from "../src/ai-keys.js";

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

  it.each([
    [400, "rejected"],
    [403, "rejected"],
    [429, "rate-limited"],
    [503, "network"],
    [404, "other"],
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
