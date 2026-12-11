import type { CacheStore } from "@job-radar/core";
import { completed, indexedDbDatabase, type IndexedDbDatabase, type IndexedDbFactory, type StoreDeclaration } from "./indexeddb-database.js";

const ENTRIES = "entries";

/** The object store that holds the cache entries; declare it in a database that holds more stores. */
export const cacheStoreDeclaration: StoreDeclaration = { name: ENTRIES, since: 1 };

/**
 * A cache store in the object store `entries` of `database`: text values by text key. It fails where
 * the database cannot be opened; the runner then carries on without a cache.
 */
export function cacheStoreIn(database: IndexedDbDatabase): CacheStore {
  const entries = (mode: IDBTransactionMode) => database.transaction(ENTRIES, mode);
  return {
    async get(key) {
      const { transaction, store } = await entries("readonly");
      const request = store.get(key);
      await completed(transaction);
      const value: unknown = request.result;
      return typeof value === "string" ? value : undefined;
    },
    async set(key, value) {
      const { transaction, store } = await entries("readwrite");
      store.put(value, key);
      await completed(transaction);
    },
    async prune(isExpired) {
      const { transaction, store } = await entries("readwrite");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const value: unknown = cursor.value;
        if (typeof value !== "string" || isExpired(value)) cursor.delete();
        cursor.continue();
      };
      await completed(transaction);
    },
  };
}

/**
 * A cache store in the browser's IndexedDB: text values by text key in the database `name`. It fails
 * where IndexedDB is missing or blocked (private mode, blocked site data); the runner then carries on
 * without a cache. After a failed or closed connection, the next call opens the database again, so
 * that a later run has a cache again.
 */
export function indexedDbCacheStore(name = "job-radar-cache", factory?: IndexedDbFactory): CacheStore {
  return cacheStoreIn(indexedDbDatabase(name, [cacheStoreDeclaration], factory));
}
