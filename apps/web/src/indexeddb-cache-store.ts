import type { CacheStore } from "@job-radar/core";

const DATABASE_VERSION = 1;
const ENTRIES = "entries";

/** The browser's IndexedDB, or undefined where it has none. */
function browserIndexedDb(): IDBFactory | undefined {
  return typeof indexedDB === "undefined" ? undefined : indexedDB;
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

function openDatabase(name: string, factory: IDBFactory | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new DOMException("IndexedDB is not available", "NotSupportedError"));
      return;
    }
    const request = factory.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(ENTRIES);
    request.onsuccess = () => {
      const database = request.result;
      // Another tab that opens a newer version must not wait for this one.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new DOMException(`IndexedDB database ${name} is blocked`, "AbortError"));
  });
}

/**
 * A cache store in the browser's IndexedDB: text values by text key in the database `name`. It fails
 * where IndexedDB is missing or blocked (private mode, blocked site data); the runner then carries on
 * without a cache.
 */
export function indexedDbCacheStore(name = "job-radar-cache", factory: IDBFactory | undefined = browserIndexedDb()): CacheStore {
  let opening: Promise<IDBDatabase> | undefined;
  const entries = async (mode: IDBTransactionMode) => {
    const transaction = (await (opening ??= openDatabase(name, factory))).transaction(ENTRIES, mode);
    return { transaction, store: transaction.objectStore(ENTRIES) };
  };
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
