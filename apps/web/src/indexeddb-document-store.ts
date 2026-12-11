import { JobRadarError, type DocumentStore } from "@job-radar/core";
import { completed, type IndexedDbDatabase } from "./indexeddb-database.js";

/**
 * A document store in the object store `storeName` of `database`: JSON-like values by text id, kept as IndexedDB's
 * structured clone. The object store must be declared in the database. Rejects with a `JobRadarError` where the database
 * cannot be opened or written (private mode, blocked site data, full disk).
 */
export function documentStoreIn(database: IndexedDbDatabase, storeName: string): DocumentStore {
  /** Runs `use` on the object store and waits for the commit; every failure of the database is a `JobRadarError`. */
  async function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => () => T): Promise<T> {
    try {
      const { transaction, store } = await database.transaction(storeName, mode);
      const result = use(store);
      await completed(transaction);
      return result();
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("INVALID_CONFIG", `The browser database cannot be used for ${storeName}: it is not available, blocked or full`, { cause: error });
    }
  }
  return {
    get: (id) =>
      run("readonly", (store) => {
        const request = store.get(id);
        return () => request.result as unknown;
      }),
    put: (id, document) =>
      document === undefined
        ? Promise.reject(new JobRadarError("INVALID_CONFIG", "A document store cannot hold undefined; remove the document instead"))
        : run("readwrite", (store) => {
        store.put(document, id);
        return () => undefined;
      }),
    remove: (id) =>
      run("readwrite", (store) => {
        store.delete(id);
        return () => undefined;
      }),
    ids: () =>
      run("readonly", (store) => {
        const request = store.getAllKeys();
        return () => request.result.filter((key): key is string => typeof key === "string");
      }),
  };
}
