import { applicationFor, applicationStoreOn, memoryDocumentStore, type Application, type ApplicationStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbApplicationStore } from "../src/indexeddb-profile-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);

const application = (id: string, text: string | null = "Build the platform."): Application =>
  applicationFor({
    snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false, url: "https://fakeboard.invalid/p1" },
    text: text ?? undefined,
    variantId: "backend",
    appliedOn: "2026-12-06",
  });

const stores = (applicationStore: ApplicationStore) => webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), applicationStore });
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { applications: section } });

describe("the applications in the backup", () => {
  it("survive an export and import round trip, with their frozen text and a missing text", async () => {
    const source = indexedDbApplicationStore(new IDBFactory());
    await source.create(application("fakeboard:p1"));
    await source.create(application("fakeboard:p2", null));
    const text = await exportLocalData(stores(source), NOW);
    expect(JSON.parse(text).stores.applications.applications).toHaveLength(2);

    const target = indexedDbApplicationStore(new IDBFactory());
    await target.create(application("fakeboard:stale"));
    const result = await importLocalData(stores(target), text);
    expect(result.restored).toContain("applications");
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
    await expect(target.get("fakeboard:p2")).resolves.toMatchObject({ textMissing: true, snapshot: { text: "" } });
  });

  it("have no section while there are none", async () => {
    const text = await exportLocalData(stores(applicationStoreOn(memoryDocumentStore())), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("applications");
  });

  it.each([
    ["an invalid application", { schemaVersion: 1, applications: [{ ...application("fakeboard:p9"), appliedOn: "soon" }] }],
    ["a newer application format", { schemaVersion: 2, applications: [] }],
    ["a duplicate application", { schemaVersion: 1, applications: [application("fakeboard:p9"), application("fakeboard:p9")] }],
  ])("reject %s before anything is replaced", async (_name, section) => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(application("fakeboard:p1"));
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file(section))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });

  it("reject a file of a newer export format before anything is replaced", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(application("fakeboard:p1"));
    const before = await store.dataset();
    await expect(importLocalData(stores(store), file({ schemaVersion: 1, applications: [] }, 99))).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});
