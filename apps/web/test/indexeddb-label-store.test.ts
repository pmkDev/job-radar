import { LABEL_SCHEMA_VERSION, type PostingSnapshot, type RatingRequest } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { indexedDbLabelStore, indexedDbProfileStore, labelStoreDeclaration, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";

const snapshot = (fields: Partial<PostingSnapshot> = {}): PostingSnapshot => ({
  id: "fakeboard:p1",
  sourceId: "fakeboard",
  source: "Fake Board",
  company: "Acme Widgets",
  title: "Platform Engineer",
  locations: [],
  workModel: "unknown",
  remote: false,
  text: "Build the platform.",
  ...fields,
});
const request = (fields: Partial<RatingRequest> = {}): RatingRequest => ({ variantId: "backend", postingId: "fakeboard:p1", rating: 2, ratedOn: "2026-12-06", snapshot: snapshot(), ...fields });

describe("indexedDbLabelStore", () => {
  it("holds nothing in a new browser", async () => {
    await expect(indexedDbLabelStore(new IDBFactory()).list()).resolves.toEqual([]);
  });

  it("keeps a rating for a store opened later on the same database, as after a reload", async () => {
    const factory = new IDBFactory();
    const saved = await indexedDbLabelStore(factory).rate(request());
    await expect(indexedDbLabelStore(factory).list()).resolves.toEqual([saved]);
  });

  it("keeps the first snapshot when the rating changes, also across reopened stores", async () => {
    const factory = new IDBFactory();
    await indexedDbLabelStore(factory).rate(request());
    const changed = await indexedDbLabelStore(factory).rate(request({ rating: 0, ratedOn: "2026-12-07", snapshot: snapshot({ text: "Changed." }) }));
    expect(changed).toMatchObject({ rating: 0, ratedOn: "2026-12-07", snapshot: { text: "Build the platform." } });
  });

  it("removes a rating", async () => {
    const factory = new IDBFactory();
    const store = indexedDbLabelStore(factory);
    await store.rate(request());
    await store.remove("backend", "fakeboard:p1");
    await expect(indexedDbLabelStore(factory).list()).resolves.toEqual([]);
  });

  it("reports a damaged stored label and leaves it untouched", async () => {
    const factory = new IDBFactory();
    const documents = documentStoreIn(userDataDatabase(factory), labelStoreDeclaration.name);
    await documents.put("backend/x", { schemaVersion: LABEL_SCHEMA_VERSION, variantId: "backend", rating: 9 });
    await expect(indexedDbLabelStore(factory).list()).rejects.toMatchObject({ code: "INVALID_LABEL" });
    expect(await documents.get("backend/x")).toMatchObject({ rating: 9 });
  });

  it("stays apart from the profile in the same database", async () => {
    const factory = new IDBFactory();
    await indexedDbLabelStore(factory).rate(request());
    await expect(indexedDbProfileStore(factory).load()).resolves.toBeUndefined();
  });

  it("adds the labels to a database that held only the profile", async () => {
    const factory = new IDBFactory();
    const old = indexedDbDatabase("job-radar-data", [profileStoreDeclaration], factory);
    await documentStoreIn(old, "profile").put("profile", { kept: true });
    await indexedDbLabelStore(factory).rate(request());
    await expect(documentStoreIn(userDataDatabase(factory), "profile").get("profile")).resolves.toEqual({ kept: true });
  });

  it("keeps the criteria and a replaced dataset for a store opened later, as after a reload", async () => {
    const factory = new IDBFactory();
    const first = indexedDbLabelStore(factory);
    await first.rate(request({ variantId: "old" }));
    await first.replaceDataset({ schemaVersion: LABEL_SCHEMA_VERSION, criteria: "Fit of the daily work.", labels: [{ schemaVersion: LABEL_SCHEMA_VERSION, variantId: "backend", rating: 1, ratedOn: "2026-12-06", snapshot: snapshot() }] });
    const reopened = indexedDbLabelStore(factory);
    await expect(reopened.dataset()).resolves.toMatchObject({ criteria: "Fit of the daily work.", labels: [{ variantId: "backend", rating: 1 }] });
    await expect(reopened.list()).resolves.toHaveLength(1);
  });
});
