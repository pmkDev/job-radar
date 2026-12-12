import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { indexedDbRerankCache, indexedDbVectorStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { rerankCacheDeclaration } from "../src/indexeddb-rerank-cache.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";

describe("indexedDbRerankCache", () => {
  it("holds nothing in a new browser", async () => {
    await expect(indexedDbRerankCache(new IDBFactory()).get(["a", "b"])).resolves.toEqual([undefined, undefined]);
  });

  it("saves results and reads them back per key, in the order of the keys, also from a cache opened later", async () => {
    const factory = new IDBFactory();
    await indexedDbRerankCache(factory).put([
      { key: "a", result: { score: 80, label: "strong" } },
      { key: "b", result: { score: 10, label: "weak" } },
    ]);
    await expect(indexedDbRerankCache(factory).get(["b", "missing", "a"])).resolves.toEqual([{ score: 10, label: "weak" }, undefined, { score: 80, label: "strong" }]);
  });

  it("replaces the result under a key", async () => {
    const cache = indexedDbRerankCache(new IDBFactory());
    await cache.put([{ key: "a", result: { score: 80, label: "strong" } }]);
    await cache.put([{ key: "a", result: { score: 45, label: "partial" } }]);
    await expect(cache.get(["a"])).resolves.toEqual([{ score: 45, label: "partial" }]);
  });

  it("reads a damaged entry as missing, and a new result replaces it", async () => {
    const factory = new IDBFactory();
    const cache = indexedDbRerankCache(factory);
    const raw = documentStoreIn(userDataDatabase(factory), rerankCacheDeclaration.name);
    await cache.put([{ key: "good", result: { score: 80, label: "strong" } }]);
    await raw.put("text", "not a result");
    await raw.put("range", { score: 500, label: "strong" });
    await raw.put("label", { score: 80, label: "weak" });
    await expect(cache.get(["good", "text", "range", "label"])).resolves.toEqual([{ score: 80, label: "strong" }, undefined, undefined, undefined]);
    await cache.put([{ key: "text", result: { score: 10, label: "weak" } }]);
    await expect(cache.get(["text"])).resolves.toEqual([{ score: 10, label: "weak" }]);
  });

  it("fails with a JobRadarError where the database cannot be opened", async () => {
    const cache = indexedDbRerankCache({ open: () => { throw new DOMException("blocked", "SecurityError"); } });
    await expect(cache.get(["a"])).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(cache.put([{ key: "a", result: { score: 1, label: "weak" } }])).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("is added to a database that held the profile, the labels and the vectors, and keeps them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration], factory);
    await documentStoreIn(old, "profile").put("profile", { kept: true });
    await indexedDbVectorStore(factory).put([{ key: "v", vector: [1] }]);
    await indexedDbRerankCache(factory).put([{ key: "a", result: { score: 80, label: "strong" } }]);
    await expect(documentStoreIn(userDataDatabase(factory), "profile").get("profile")).resolves.toEqual({ kept: true });
    await expect(indexedDbVectorStore(factory).get(["v"])).resolves.toEqual([[1]]);
    await expect(indexedDbRerankCache(factory).get(["a"])).resolves.toEqual([{ score: 80, label: "strong" }]);
  });
});
