import { cosineSimilarity } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { FAKE_EMBEDDING_MODEL, fakeHashingEmbedder } from "../src/fake-embedder.js";

describe("fakeHashingEmbedder", () => {
  it("gives equal vectors for equal texts and one vector of the same length per text", async () => {
    const embedder = fakeHashingEmbedder();
    expect(embedder.model).toBe(FAKE_EMBEDDING_MODEL);
    const [a, b, c] = await embedder.embed(["Rust backend services", "Rust backend services", "Gardening and lawns"]);
    expect(a).toEqual(b);
    expect(c?.length).toBe(a?.length);
  });

  it("makes texts that share words closer than texts that share none", async () => {
    const [query, near, far] = await fakeHashingEmbedder().embed(["Rust backend services", "Backend services in Rust", "Gardening and lawns"]);
    expect(cosineSimilarity(query ?? [], near ?? [])).toBeGreaterThan(cosineSimilarity(query ?? [], far ?? []));
    expect(cosineSimilarity(query ?? [], near ?? [])).toBeGreaterThan(0.9);
  });

  it("makes another fake model with its own name, vector length and seed", async () => {
    const other = fakeHashingEmbedder({ model: "fake-hashing-other", dimensions: 64, seed: 7 });
    expect(other.model).toBe("fake-hashing-other");
    const [other1] = await other.embed(["Rust backend services"]);
    const [base] = await fakeHashingEmbedder().embed(["Rust backend services"]);
    expect(other1?.length).toBe(64);
    expect(base?.length).toBe(256);
  });
});
