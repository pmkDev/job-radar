import { PROFILE_DOCUMENT_ID, PROFILE_SCHEMA_VERSION, parseProfileText, type Profile } from "@job-radar/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { indexedDbCacheStore } from "../src/indexeddb-cache-store.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { indexedDbProfileStore, profileStoreDeclaration, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { indexedDbDatabase } from "../src/indexeddb-database.js";

const exampleText = readFileSync(fileURLToPath(new URL("../../../profile.example.json", import.meta.url)), "utf8");
const example = (): Profile => parseProfileText(exampleText);

/** The raw document under `id`, read behind the profile store's back. */
const rawDocuments = (factory: IDBFactory) => documentStoreIn(userDataDatabase(factory), profileStoreDeclaration.name);

afterEach(() => vi.unstubAllGlobals());

describe("indexedDbProfileStore", () => {
  it("holds nothing in a new browser", async () => {
    await expect(indexedDbProfileStore(new IDBFactory()).load()).resolves.toBeUndefined();
  });

  it("keeps a saved profile for a store opened later on the same database, as after a reload", async () => {
    const factory = new IDBFactory();
    const saved = await indexedDbProfileStore(factory).save(example());

    const reopened = await indexedDbProfileStore(factory).load();
    expect(reopened).toEqual(saved);
    expect(reopened?.master.positions.length).toBeGreaterThan(0);
  });

  it("raises the version on every save, also across reopened stores", async () => {
    const factory = new IDBFactory();
    const first = await indexedDbProfileStore(factory).save(example());
    const second = await indexedDbProfileStore(factory).save(first);
    const third = await indexedDbProfileStore(factory).save(second);

    expect(first.profileVersion).toBeGreaterThan(example().profileVersion);
    expect(second.profileVersion).toBeGreaterThan(first.profileVersion);
    expect((await indexedDbProfileStore(factory).load())?.profileVersion).toBe(third.profileVersion);
    expect(third.profileVersion).toBeGreaterThan(second.profileVersion);
  });

  it("reports a damaged stored value and leaves it untouched, also when saving", async () => {
    const factory = new IDBFactory();
    const damaged = { ...JSON.parse(exampleText), profileVersion: "three" };
    await rawDocuments(factory).put(PROFILE_DOCUMENT_ID, damaged);
    const store = indexedDbProfileStore(factory);

    await expect(store.load()).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    await expect(store.save(example())).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    await expect(rawDocuments(factory).get(PROFILE_DOCUMENT_ID)).resolves.toEqual(damaged);
  });

  it("reports a profile of a newer schema version and leaves it untouched, also when saving", async () => {
    const factory = new IDBFactory();
    const newer = { ...JSON.parse(exampleText), schemaVersion: PROFILE_SCHEMA_VERSION + 1, addedLater: { kept: true } };
    await rawDocuments(factory).put(PROFILE_DOCUMENT_ID, newer);
    const store = indexedDbProfileStore(factory);

    await expect(store.load()).rejects.toMatchObject({ code: "INVALID_PROFILE", message: expect.stringContaining("newer") });
    await expect(store.save(example())).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    await expect(rawDocuments(factory).get(PROFILE_DOCUMENT_ID)).resolves.toEqual(newer);
  });

  it("reports an unknown field at the current schema version as damaged, not as newer", async () => {
    const factory = new IDBFactory();
    await rawDocuments(factory).put(PROFILE_DOCUMENT_ID, { ...JSON.parse(exampleText), addedLater: true });

    const error = await indexedDbProfileStore(factory).load().catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: "INVALID_PROFILE" });
    expect((error as Error).message).not.toContain("newer");
    expect((error as Error).message).toContain("addedLater");
  });

  it("never gives two concurrent saves from two store instances the same version", async () => {
    const factory = new IDBFactory();
    const first = indexedDbProfileStore(factory);
    const second = indexedDbProfileStore(factory);
    const saves = await Promise.all([first.save(example()), second.save(example()), first.save(example()), second.save(example())]);
    const versions = saves.map(({ profileVersion }) => profileVersion);

    expect(new Set(versions).size).toBe(4);
    expect((await first.load())?.profileVersion).toBe(Math.max(...versions));
  });

  it("refuses to save a profile with another profileId and replaces it only explicitly", async () => {
    const factory = new IDBFactory();
    const store = indexedDbProfileStore(factory);
    const stored = await store.save(example());
    const other = { ...example(), profileId: "other-profile" };

    await expect(store.save(other)).rejects.toMatchObject({ code: "INVALID_PROFILE", message: expect.stringContaining("replace") });
    await expect(store.load()).resolves.toEqual(stored);
    const replaced = await store.replace(other);
    expect(replaced.profileId).toBe("other-profile");
    await expect(store.load()).resolves.toEqual(replaced);
  });

  it("names a value the database cannot copy, apart from an unavailable database", async () => {
    const documents = documentStoreIn(userDataDatabase(new IDBFactory()), profileStoreDeclaration.name);
    const uncloneable = { run: () => 1 };

    const put = await documents.put("x", uncloneable).catch((e: unknown) => e as Error);
    const update = await documents.update("x", () => uncloneable).catch((e: unknown) => e as Error);
    for (const error of [put, update]) {
      expect(error).toMatchObject({ code: "INVALID_CONFIG", message: expect.stringContaining("cannot be stored") });
      expect((error as Error).message).not.toContain("not available");
    }
    await expect(documents.get("x")).resolves.toBeUndefined();
  });

  it("writes nothing when the change of an update throws", async () => {
    const documents = documentStoreIn(userDataDatabase(new IDBFactory()), profileStoreDeclaration.name);
    await documents.put("x", { a: 1 });

    await expect(documents.update("x", () => { throw new Error("no"); })).rejects.toThrow("no");
    await expect(documents.get("x")).resolves.toEqual({ a: 1 });
  });

  it("fails with a JobRadarError where IndexedDB is missing", async () => {
    const store = documentStoreIn(indexedDbDatabase("radar-test", [profileStoreDeclaration], undefined), profileStoreDeclaration.name);

    await expect(store.get(PROFILE_DOCUMENT_ID)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.put(PROFILE_DOCUMENT_ID, {})).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("lists ids in ascending order and refuses undefined, like the memory store", async () => {
    const documents = documentStoreIn(userDataDatabase(new IDBFactory()), profileStoreDeclaration.name);
    await documents.put("b", 1);
    await documents.put("a", 2);

    await expect(documents.ids()).resolves.toEqual(["a", "b"]);
    await expect(documents.put("c", undefined)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(documents.ids()).resolves.toEqual(["a", "b"]);
  });

  it("is separate from the cache database, so a cache that is cleared or full does not touch the profile", async () => {
    const factory = new IDBFactory();
    const saved = await indexedDbProfileStore(factory).save(example());
    await indexedDbCacheStore("job-radar-cache", factory).set("entry", "value");
    await factory.deleteDatabase("job-radar-cache");

    await expect(indexedDbProfileStore(factory).load()).resolves.toEqual(saved);
  });

  it("never sends a request and never reads or writes the browser's local storage, where the keys are", async () => {
    const fetch = vi.fn();
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn(), key: vi.fn(), length: 0 };
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("XMLHttpRequest", fetch);
    const factory = new IDBFactory();

    await indexedDbProfileStore(factory).save(await indexedDbProfileStore(factory).save(example()));
    await indexedDbProfileStore(factory).load();

    expect(fetch).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
