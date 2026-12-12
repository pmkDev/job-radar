import {
  defaultAiTaskSettings,
  fakeAiProvider,
  rankJobs,
  type AiTaskSetting,
  type ProfileMaster,
  type ProfileVariant,
  type RankableJob,
  type Transport,
  type TransportRequest,
} from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { aiProviderFactory, type AiKeyProvider } from "../src/ai-keys.js";
import { embeddingTaskEmbedder } from "../src/embedding-task.js";
import { indexedDbVectorStore } from "../src/indexeddb-profile-store.js";

/** Invented data only; no request leaves the test. */
const KEY = "invented-embedding-test-key";
const VOCABULARY = ["backend", "engineer", "cook", "soup"];

const master: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };
const variant: ProfileVariant = { id: "test-variant", label: "Test", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] };
const job = (id: string, title: string, workModel: RankableJob["workModel"] = "remote"): RankableJob => ({
  id,
  source: "fakeboard",
  company: "Quillfeather Example GmbH",
  title,
  locations: ["Berlin"],
  workModel,
  remote: workModel === "remote",
  url: `https://fakeboard.invalid/${id}`,
});

const vectorOf = (text: string): number[] => {
  const words = text.toLowerCase().split(/[^a-z]+/);
  return VOCABULARY.map((word) => words.filter((candidate) => candidate === word).length);
};

/** A transport that plays Ollama (OpenAI-compatible) and Gemini embedding endpoints with invented answers and records the texts it was asked to embed. */
function embeddingTransport(): { transport: Transport; requests: TransportRequest[]; texts: string[] } {
  const requests: TransportRequest[] = [];
  const texts: string[] = [];
  const respond = (body: unknown) => {
    const text = JSON.stringify(body);
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  const transport: Transport = async (request) => {
    requests.push(request);
    const body = JSON.parse(request.body ?? "{}") as { input?: string[]; requests?: { content: { parts: { text: string }[] } }[] };
    if (request.url.includes("batchEmbedContents")) {
      const asked = (body.requests ?? []).map((item) => item.content.parts[0]?.text ?? "");
      texts.push(...asked);
      return respond({ embeddings: asked.map((text) => ({ values: vectorOf(text) })) });
    }
    const asked = body.input ?? [];
    texts.push(...asked);
    return respond({ data: asked.map((text, index) => ({ index, embedding: vectorOf(text) })) });
  };
  return { transport, requests, texts };
}

const setting = (provider: AiTaskSetting["provider"], model: string, enabled = true): AiTaskSetting => ({ provider, model, enabled, costLimitUsd: 0.25 });

describe("the dense stage with the embedding task settings and the persistent vector store", () => {
  for (const [provider, model, urlPart] of [
    ["ollama", "nomic-embed-text:v1.5", "/v1/embeddings"],
    ["gemini", "gemini-embedding-2", "batchEmbedContents"],
  ] as const) {
    describe(provider, () => {
      const run = async (factory: IDBFactory, chosen: AiTaskSetting, transport: Transport) => {
        const providerFor = (id: AiKeyProvider) => aiProviderFactory(transport)(id, id === "ollama" ? "" : KEY);
        const embedder = embeddingTaskEmbedder(chosen, providerFor);
        if (!embedder) throw new Error("expected an embedder");
        return rankJobs([job("t1", "Cook"), job("t2", "Backend Engineer"), job("t3", "Soup Cook")], variant, {
          dense: { embedder, store: indexedDbVectorStore(factory), queryBuilder: "target-role", master },
        });
      };

      it("embeds through the provider's adapter, ranks by similarity and finds the vectors again after a reload", async () => {
        const factory = new IDBFactory();
        const { transport, requests, texts } = embeddingTransport();
        const first = await run(factory, setting(provider, model), transport);
        expect(first.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1", "t3"]);
        expect(first.stages.find((s) => s.stage === "dense")).toMatchObject({ stage: "dense", ran: true, embedded: 4 });
        expect(requests.every((request) => request.url.includes(urlPart))).toBe(true);
        expect(texts).toHaveLength(4);

        // A second run, with a new store on the same database as after a reload, embeds nothing.
        requests.length = 0;
        const second = await run(factory, setting(provider, model), transport);
        expect(second.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1", "t3"]);
        expect(second.stages.find((s) => s.stage === "dense")).toMatchObject({ embedded: 0 });
        expect(requests).toEqual([]);
      });

      it("embeds everything again after the configured model changes", async () => {
        const factory = new IDBFactory();
        const { transport, requests } = embeddingTransport();
        await run(factory, setting(provider, model), transport);
        requests.length = 0;
        const changed = await run(factory, setting(provider, `${model}-other`), transport);
        expect(changed.stages.find((s) => s.stage === "dense")).toMatchObject({ embedded: 4 });
        expect(requests.length).toBeGreaterThan(0);
      });
    });
  }

  it("embeds only the postings that survived the hard filters", async () => {
    const factory = new IDBFactory();
    const { transport, texts } = embeddingTransport();
    const embedder = embeddingTaskEmbedder(setting("ollama", "nomic-embed-text:v1.5"), (id) => aiProviderFactory(transport)(id, ""));
    const strict: ProfileVariant = { ...variant, conditions: { workModels: ["on-site"] } };
    const result = await rankJobs([job("t1", "Cook", "remote"), job("t2", "Soup Cook", "on-site")], strict, {
      dense: { embedder: embedder!, store: indexedDbVectorStore(factory), queryBuilder: "target-role", master },
    });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2"]);
    expect(texts).toEqual(["Backend Engineer", "Soup Cook"]);
  });
});

describe("embeddingTaskEmbedder", () => {
  it("names the provider and the model in its cache model, so that either change recomputes", () => {
    const providerFor = () => fakeAiProvider().provider;
    expect(embeddingTaskEmbedder(setting("ollama", "nomic-embed-text:v1.5"), providerFor)?.model).toBe("ollama/nomic-embed-text:v1.5");
    expect(embeddingTaskEmbedder(setting("gemini", "gemini-embedding-2"), providerFor)?.model).toBe("gemini/gemini-embedding-2");
  });

  it("sends the configured model id to the provider", async () => {
    const fake = fakeAiProvider({ embeddings: [{ vectors: [[1, 0]] }] });
    const embedder = embeddingTaskEmbedder(setting("gemini", "gemini-embedding-2"), () => fake.provider);
    await embedder?.embed(["Backend"]);
    expect(fake.requests).toEqual([{ model: "gemini-embedding-2", texts: ["Backend"] }]);
  });

  it("gives no embedder for a task that is off or runs in the page", () => {
    const providerFor = () => fakeAiProvider().provider;
    expect(embeddingTaskEmbedder(setting("ollama", "nomic-embed-text:v1.5", false), providerFor)).toBeUndefined();
    expect(embeddingTaskEmbedder(defaultAiTaskSettings().embedding, providerFor)).toBeUndefined();
  });

  it("fails clearly for a provider that is not set up or has no embeddings", () => {
    expect(() => embeddingTaskEmbedder(setting("gemini", "gemini-embedding-2"), () => undefined)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
    const chatOnly = fakeAiProvider({ capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false } }).provider;
    expect(() => embeddingTaskEmbedder(setting("anthropic", "claude-sonnet-5-5"), () => chatOnly)).toThrowError(expect.objectContaining({ code: "UNSUPPORTED_CAPABILITY" }));
  });
});
