import { describe, expect, it } from "vitest";
import { BROWSER_MODEL_CANDIDATES } from "@job-radar/core";
import { embeddingModelName, nodeEmbedder, type CreateExtractor } from "../src/node-embedder.js";
import { latestCommit, type FetchJson } from "../src/model-revision.js";

const e5 = BROWSER_MODEL_CANDIDATES[0] as (typeof BROWSER_MODEL_CANDIDATES)[number];
const gemma = BROWSER_MODEL_CANDIDATES[1] as (typeof BROWSER_MODEL_CANDIDATES)[number];
const revision = "0123456789abcdef0123456789abcdef01234567";

/** A feature extractor that records what it was asked and gives each text a vector of its length, so that no weights are needed. */
function fakeExtractor(options: { broken?: boolean } = {}) {
  const batches: string[][] = [];
  const loads: string[] = [];
  const createExtractor: CreateExtractor = async (candidate, commit) => {
    loads.push(`${candidate.id}@${commit}`);
    return async (texts, run) => {
      batches.push(texts);
      expect(run).toEqual({ pooling: "mean", normalize: true });
      return { tolist: () => (options.broken ? [[1]] : texts.map((text) => [text.length, 1])) };
    };
  };
  return { createExtractor, batches, loads };
}

describe("nodeEmbedder", () => {
  it("names the model the way the app does and loads it once, at the commit, on the first text", async () => {
    const { createExtractor, loads } = fakeExtractor();
    const embedder = nodeEmbedder(e5, revision, createExtractor);
    expect(embedder.model).toBe(`browser/${e5.id}@0123456789ab`);
    expect(embedder.model).toBe(embeddingModelName(e5.id, revision));
    expect(loads).toEqual([]);
    await embedder.embed(["a"]);
    await embedder.embed(["b"]);
    expect(loads).toEqual([`${e5.id}@${revision}`]);
  });

  it("puts the candidate's text prefix in front of every text, and each candidate has its own", async () => {
    const first = fakeExtractor();
    await nodeEmbedder(e5, revision, first.createExtractor).embed(["Backend Engineer", "Soup cook"]);
    expect(first.batches).toEqual([["query: Backend Engineer", "query: Soup cook"]]);
    const second = fakeExtractor();
    await nodeEmbedder(gemma, revision, second.createExtractor).embed(["Backend Engineer"]);
    expect(second.batches).toEqual([["task: sentence similarity | query: Backend Engineer"]]);
  });

  it("runs the model in small batches and returns one vector per text in order", async () => {
    const { createExtractor, batches } = fakeExtractor();
    const texts = Array.from({ length: 19 }, (_, index) => "x".repeat(index + 1));
    const vectors = await nodeEmbedder({ ...e5, textPrefix: "" }, revision, createExtractor).embed(texts);
    expect(vectors.map(([length]) => length)).toEqual(texts.map((text) => text.length));
    expect(batches.map((batch) => batch.length)).toEqual([8, 8, 3]);
  });

  it("fails with a typed error when the model does not return one vector per text", async () => {
    const { createExtractor } = fakeExtractor({ broken: true });
    await expect(nodeEmbedder(e5, revision, createExtractor).embed(["a", "b"])).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("latestCommit", () => {
  const answer = (body: unknown, status = 200): FetchJson => async () => ({ ok: status === 200, status, json: async () => body });

  it("reads the commit from the model host's answer and asks the model's address", async () => {
    const asked: string[] = [];
    const fetchJson: FetchJson = async (address) => {
      asked.push(address);
      return { ok: true, status: 200, json: async () => ({ sha: revision }) };
    };
    expect(await latestCommit("Invented/model", fetchJson)).toBe(revision);
    expect(asked).toEqual(["https://huggingface.co/api/models/Invented/model"]);
  });

  it("fails with a typed error that names the way out when the host does not answer, answers with an error, or names no full commit", async () => {
    await expect(latestCommit("Invented/model", async () => Promise.reject(new TypeError("fetch failed")))).rejects.toMatchObject({ code: "NETWORK", message: expect.stringContaining("--revision Invented/model=<commit>") });
    await expect(latestCommit("Invented/model", answer({}, 404))).rejects.toMatchObject({ code: "NETWORK", message: expect.stringContaining("404") });
    await expect(latestCommit("Invented/model", answer({ sha: "main" }))).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await expect(latestCommit("Invented/model", answer("nope"))).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});
