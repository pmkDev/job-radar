import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { indexedDbVectorStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";

describe("indexedDbVectorStore", () => {
  it("holds nothing in a new browser", async () => {
    const store = indexedDbVectorStore(new IDBFactory());
    await expect(store.get(["a", "b"])).resolves.toEqual([undefined, undefined]);
    await expect(store.search([1, 0], { among: ["a"] })).resolves.toEqual([]);
  });

  it("saves vectors and reads them back per key, in the order of the keys, also from a store opened later", async () => {
    const factory = new IDBFactory();
    await indexedDbVectorStore(factory).put([
      { key: "a", vector: [1, 0] },
      { key: "b", vector: [0.5, 0.25] },
    ]);
    const reopened = indexedDbVectorStore(factory);
    await expect(reopened.get(["b", "missing", "a"])).resolves.toEqual([[0.5, 0.25], undefined, [1, 0]]);
  });

  it("replaces the vector under a key", async () => {
    const store = indexedDbVectorStore(new IDBFactory());
    await store.put([{ key: "a", vector: [1, 0] }]);
    await store.put([{ key: "a", vector: [0, 1] }]);
    await expect(store.get(["a"])).resolves.toEqual([[0, 1]]);
  });

  it("deletes by key and ignores a key it does not hold", async () => {
    const store = indexedDbVectorStore(new IDBFactory());
    await store.put([
      { key: "a", vector: [1, 0] },
      { key: "b", vector: [0, 1] },
    ]);
    await store.delete(["a", "missing"]);
    await expect(store.get(["a", "b"])).resolves.toEqual([undefined, [0, 1]]);
  });

  it("searches like the memory store: best first, equal scores by key, only the given keys, with a limit", async () => {
    const store = indexedDbVectorStore(new IDBFactory());
    await store.put([
      { key: "a", vector: [1, 0] },
      { key: "b", vector: [1, 1] },
      { key: "c", vector: [0, 1] },
      { key: "d", vector: [2, 0] },
      { key: "e", vector: [-1, 0] },
    ]);
    const hits = await store.search([1, 0], { among: ["e", "d", "c", "b", "a", "missing"] });
    expect(hits.map((hit) => hit.key)).toEqual(["a", "d", "b", "c", "e"]);
    expect(hits.map((hit) => Number(hit.score.toFixed(6)))).toEqual([1, 1, 0.707107, 0, -1]);
    expect((await store.search([1, 0], { among: ["a", "b", "c", "d"], limit: 2 })).map((hit) => hit.key)).toEqual(["a", "d"]);
    await expect(store.search([1, 0], { among: ["a"], limit: 0 })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("ignores a damaged entry instead of failing, and a new vector replaces it", async () => {
    const factory = new IDBFactory();
    const store = indexedDbVectorStore(factory);
    const raw = documentStoreIn(userDataDatabase(factory), vectorStoreDeclaration.name);
    await store.put([{ key: "good", vector: [1, 0] }]);
    await raw.put("text", "not a vector");
    await raw.put("empty", []);
    await raw.put("words", ["a", "b"]);
    await raw.put("hole", [1, null]);
    await raw.put("object", { vector: [1, 0] });

    await expect(store.get(["good", "text", "empty", "words", "hole", "object"])).resolves.toEqual([[1, 0], undefined, undefined, undefined, undefined, undefined]);
    const hits = await store.search([1, 0], { among: ["good", "text", "empty", "words", "hole", "object"] });
    expect(hits.map((hit) => hit.key)).toEqual(["good"]);

    await store.put([{ key: "text", vector: [0, 1] }]);
    await expect(store.get(["text"])).resolves.toEqual([[0, 1]]);
  });

  it("skips a vector of another length in a search, as it comes from another model", async () => {
    const store = indexedDbVectorStore(new IDBFactory());
    await store.put([
      { key: "two", vector: [1, 0] },
      { key: "three", vector: [1, 0, 0] },
    ]);
    const hits = await store.search([1, 0], { among: ["two", "three"] });
    expect(hits.map((hit) => hit.key)).toEqual(["two"]);
  });

  it("fails with a JobRadarError where the database cannot be opened", async () => {
    const store = indexedDbVectorStore({ open: () => { throw new DOMException("blocked", "SecurityError"); } });
    await expect(store.get(["a"])).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("adds the vectors to a database that held the profile and the labels, and keeps both", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration], factory);
    await documentStoreIn(old, "profile").put("profile", { kept: true });
    await indexedDbVectorStore(factory).put([{ key: "a", vector: [1] }]);
    await expect(documentStoreIn(userDataDatabase(factory), "profile").get("profile")).resolves.toEqual({ kept: true });
    await expect(indexedDbVectorStore(factory).get(["a"])).resolves.toEqual([[1]]);
  });
});
