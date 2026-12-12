import { cachedRerankOf, JobRadarError, type RerankCache } from "@job-radar/core";
import { completed, type IndexedDbDatabase, type StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the rerank cache; added with database version 4. It is a cache: what it holds can be
 * computed again, so no local data export carries it.
 */
export const rerankCacheDeclaration: StoreDeclaration = { name: "rerank-results", since: 4 };

/**
 * A rerank cache in the object store `rerank-results` of `database`: the score and label by key. A damaged entry
 * reads as a result the cache does not hold, so the posting is scored again and the new result replaces it. Rejects
 * with a `JobRadarError` where the database cannot be opened or written (private mode, blocked site data, full disk).
 */
export function rerankCacheIn(database: IndexedDbDatabase): RerankCache {
  const name = rerankCacheDeclaration.name;
  async function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => () => T): Promise<T> {
    try {
      const { transaction, store } = await database.transaction(name, mode);
      const result = use(store);
      await completed(transaction);
      return result();
    } catch (error) {
      if (error instanceof JobRadarError) throw error;
      throw new JobRadarError("INVALID_CONFIG", `The browser database cannot be used for ${name}: it is not available, blocked or full`, { cause: error });
    }
  }
  return {
    get: (keys) =>
      run("readonly", (store) => {
        const requests = keys.map((key) => store.get(key));
        return () => requests.map((request) => cachedRerankOf(request.result));
      }),
    put: (entries) =>
      run("readwrite", (store) => {
        for (const { key, result } of entries) store.put({ score: result.score, label: result.label }, key);
        return () => undefined;
      }),
  };
}
