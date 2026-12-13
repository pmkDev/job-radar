import { JobRadarError } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { cacheStoreDeclaration, cacheStoreIn, indexedDbCacheStore } from "../src/indexeddb-cache-store.js";
import { completed, indexedDbDatabase, type IndexedDbDatabase } from "../src/indexeddb-database.js";

const profile = { name: "profile", since: 2 };
const labels = { name: "labels", since: 3 };

async function put(database: IndexedDbDatabase, storeName: string, key: string, value: string) {
  const { transaction, store } = await database.transaction(storeName, "readwrite");
  store.put(value, key);
  await completed(transaction);
}

async function read(database: IndexedDbDatabase, storeName: string, key: string): Promise<unknown> {
  const { transaction, store } = await database.transaction(storeName, "readonly");
  const request = store.get(key);
  await completed(transaction);
  return request.result;
}

describe("indexedDbDatabase", () => {
  it("holds a second store beside the cache store, each with its own entries", async () => {
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile], new IDBFactory());
    const cache = cacheStoreIn(database);
    await cache.set("shared-key", "cached");
    await put(database, "profile", "shared-key", "profile value");

    expect(await cache.get("shared-key")).toBe("cached");
    expect(await read(database, "profile", "shared-key")).toBe("profile value");
  });

  it("keeps the cache entries of the old database version when it gains a store", async () => {
    const factory = new IDBFactory();
    await indexedDbCacheStore("radar-test", factory).set("kept", "value");

    const upgraded = indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile], factory);
    await put(upgraded, "profile", "me", "invented profile");

    expect(await cacheStoreIn(upgraded).get("kept")).toBe("value");
    expect(await read(upgraded, "profile", "me")).toBe("invented profile");
  });

  it("goes through several upgrades in a row and keeps what each version stored", async () => {
    const factory = new IDBFactory();
    await put(indexedDbDatabase("radar-test", [cacheStoreDeclaration], factory), "entries", "a", "one");
    await put(indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile], factory), "profile", "b", "two");
    const latest = indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile, labels], factory);

    expect(await read(latest, "entries", "a")).toBe("one");
    expect(await read(latest, "profile", "b")).toBe("two");
    expect(await read(latest, "labels", "c")).toBeUndefined();
  });

  it("refuses a store that the database does not declare", async () => {
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration], new IDBFactory());

    await expect(database.transaction("profile", "readonly")).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("refuses declarations without a store or with a version that is no positive whole number", () => {
    const factory = new IDBFactory();

    expect(() => indexedDbDatabase("radar-test", [], factory)).toThrow(JobRadarError);
    expect(() => indexedDbDatabase("radar-test", [{ name: "profile", since: 0 }], factory)).toThrow(JobRadarError);
    expect(() => indexedDbDatabase("radar-test", [{ name: "profile", since: 1.5 }], factory)).toThrow(JobRadarError);
    expect(() => indexedDbDatabase("radar-test", [{ name: "profile", since: 1 }, { name: "profile", since: 2 }], factory)).toThrow(JobRadarError);
  });

  it("fails where the browser has no IndexedDB", async () => {
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration], undefined);

    await expect(database.transaction("entries", "readonly")).rejects.toMatchObject({ name: "NotSupportedError" });
  });

  it("fails at once when another connection that stays open blocks the upgrade, and opens once it is gone", async () => {
    const factory = new IDBFactory();
    const holder = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("radar-test", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("entries");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile], factory);

    await expect(database.transaction("profile", "readonly")).rejects.toMatchObject({ name: "AbortError" });
    holder.close();
    await put(database, "profile", "me", "value");
    expect(await read(database, "profile", "me")).toBe("value");
  });

  it("opens the database again after another tab closed the connection", async () => {
    const factory = new IDBFactory();
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration, profile], factory);
    await put(database, "profile", "me", "before");

    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase("radar-test");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });

    expect(await read(database, "profile", "me")).toBeUndefined();
    await put(database, "profile", "me", "after");
    expect(await read(database, "profile", "me")).toBe("after");
  });
});

describe("indexedDbDatabase with a store added without a higher version", () => {
  it("fails with a clear error instead of leaving the store missing", async () => {
    const factory = new IDBFactory();
    await put(indexedDbDatabase("radar-test", [cacheStoreDeclaration], factory), "entries", "a", "one");
    const database = indexedDbDatabase("radar-test", [cacheStoreDeclaration, { name: "profile", since: 1 }], factory);

    await expect(database.transaction("profile", "readonly")).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect(await read(indexedDbDatabase("radar-test", [cacheStoreDeclaration], factory), "entries", "a")).toBe("one");
  });
});
