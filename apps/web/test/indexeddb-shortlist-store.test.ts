import { computeShortlist, type ProfileVariant, type RankableJob } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { indexedDbShortlistStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { rerankCacheDeclaration } from "../src/indexeddb-rerank-cache.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { vectorStoreDeclaration } from "../src/indexeddb-vector-store.js";
import { shortlistStoreDeclaration } from "../src/indexeddb-shortlists.js";

/** Invented data only. */
const job = (id: string, title: string): RankableJob => ({ id, source: "fakeboard", company: "Quillfeather Example GmbH", title, locations: ["Berlin"], workModel: "remote", remote: true, url: `https://fakeboard.invalid/${id}`, descriptionText: `${title} text` });
const variant = (id: string): ProfileVariant => ({ id, label: id, targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });
const master = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };

const shortlistFor = (id: string) => computeShortlist([job("p1", "Backend Engineer"), job("p2", "Line Cook")], variant(id), { profileVersion: 1, bm25: { master }, now: () => Date.UTC(2026, 11, 13) });

describe("indexedDbShortlistStore", () => {
  it("holds nothing in a new browser", async () => {
    await expect(indexedDbShortlistStore(new IDBFactory()).get("backend")).resolves.toBeUndefined();
  });

  it("keeps the last shortlist of each variant, also for a store opened later", async () => {
    const factory = new IDBFactory();
    const backend = await shortlistFor("backend");
    const cook = await shortlistFor("cook");
    await indexedDbShortlistStore(factory).put(backend);
    await indexedDbShortlistStore(factory).put(cook);
    await indexedDbShortlistStore(factory).put({ ...backend, entries: backend.entries.slice(0, 1) });
    expect((await indexedDbShortlistStore(factory).get("backend"))?.entries).toHaveLength(1);
    await expect(indexedDbShortlistStore(factory).get("cook")).resolves.toEqual(cook);
  });

  it("reads a damaged entry as none", async () => {
    const factory = new IDBFactory();
    await documentStoreIn(userDataDatabase(factory), shortlistStoreDeclaration.name).put("backend", { schemaVersion: 1, entries: "nonsense" });
    await expect(indexedDbShortlistStore(factory).get("backend")).resolves.toBeUndefined();
  });

  it("fails with a JobRadarError where the database cannot be opened", async () => {
    const store = indexedDbShortlistStore({ open: () => { throw new DOMException("blocked", "SecurityError"); } });
    await expect(store.get("backend")).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("is added to a database that held the earlier stores, and keeps them", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration], factory);
    await documentStoreIn(old, profileStoreDeclaration.name).put("profile", { kept: true });
    const shortlist = await shortlistFor("backend");
    await indexedDbShortlistStore(factory).put(shortlist);
    await expect(documentStoreIn(userDataDatabase(factory), profileStoreDeclaration.name).get("profile")).resolves.toEqual({ kept: true });
    await expect(indexedDbShortlistStore(factory).get("backend")).resolves.toEqual(shortlist);
  });
});
