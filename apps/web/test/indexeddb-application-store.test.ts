import { applicationFor, type Application } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbApplicationStore } from "../src/indexeddb-profile-store.js";

/** An invented application with the posting's text frozen in. */
const application = (id = "fakeboard:p1"): Application =>
  applicationFor({
    snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false },
    text: "Build the platform.",
    variantId: "backend",
    appliedOn: "2026-12-06",
  });

describe("indexedDbApplicationStore", () => {
  it("holds nothing in a new browser", async () => {
    await expect(indexedDbApplicationStore(new IDBFactory()).list()).resolves.toEqual([]);
  });

  it("keeps an application with its frozen posting for a store opened later on the same database, as after a reload", async () => {
    const factory = new IDBFactory();
    await indexedDbApplicationStore(factory).create(application());
    await expect(indexedDbApplicationStore(factory).get("fakeboard:p1")).resolves.toEqual(application());
  });

  it("changes and removes an application", async () => {
    const store = indexedDbApplicationStore(new IDBFactory());
    await store.create(application());
    await store.update("fakeboard:p1", (current) => ({ ...current, notes: "Asked about the team" }));
    await expect(store.get("fakeboard:p1")).resolves.toMatchObject({ notes: "Asked about the team" });
    await store.remove("fakeboard:p1");
    await expect(store.list()).resolves.toEqual([]);
  });

  it("is added to a database that already holds the older stores, without losing them", async () => {
    const factory = new IDBFactory();
    const { indexedDbDatabase } = await import("../src/indexeddb-database.js");
    const { documentStoreIn } = await import("../src/indexeddb-document-store.js");
    const { labelStoreDeclaration, profileStoreDeclaration } = await import("../src/indexeddb-profile-store.js");
    const { vectorStoreDeclaration } = await import("../src/indexeddb-vector-store.js");
    const { rerankCacheDeclaration } = await import("../src/indexeddb-rerank-cache.js");
    const { openPositionStoreDeclaration } = await import("../src/indexeddb-open-positions.js");
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration, openPositionStoreDeclaration], factory);
    await documentStoreIn(old, "labels").put("kept", { note: "from version 5" });
    // The application store opens the database at its current version, which adds the stores the old one lacked.
    await indexedDbApplicationStore(factory).create(application());
    const { userDataDatabase } = await import("../src/indexeddb-profile-store.js");
    await expect(documentStoreIn(userDataDatabase(factory), "labels").get("kept")).resolves.toEqual({ note: "from version 5" });
    await expect(indexedDbApplicationStore(factory).list()).resolves.toHaveLength(1);
  });
});
