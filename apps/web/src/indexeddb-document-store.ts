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
      throw databaseError(error);
    }
  }
  function databaseError(error: unknown): JobRadarError {
    if (error instanceof JobRadarError) return error;
    if (error instanceof DOMException && error.name === "DataCloneError") {
      return new JobRadarError("INVALID_CONFIG", `The document cannot be stored in ${storeName}: it holds a value that the browser database cannot copy (a function or a class instance, say)`, { cause: error });
    }
    return new JobRadarError("INVALID_CONFIG", `The browser database cannot be used for ${storeName}: it is not available, blocked or full`, { cause: error });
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
    update: async (id, change) => {
      // The read and the write share one readwrite transaction, so a write from another tab cannot come between them.
      let failure: { error: unknown } | undefined;
      try {
        const { transaction, store } = await database.transaction(storeName, "readwrite");
        const read = store.get(id);
        let written: unknown;
        read.onsuccess = () => {
          try {
            const next = change(read.result as unknown);
            if (next === undefined) throw new JobRadarError("INVALID_CONFIG", "A document store cannot hold undefined; remove the document instead");
            store.put(next, id);
            written = next;
          } catch (error) {
            failure = { error };
            transaction.abort();
          }
        };
        await completed(transaction);
        return written;
      } catch (error) {
        throw databaseError(failure ? failure.error : error);
      }
    },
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
