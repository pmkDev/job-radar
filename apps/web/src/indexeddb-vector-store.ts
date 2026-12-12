import { JobRadarError, nearestVectors, type VectorEntry, type VectorStore } from "@job-radar/core";
import { completed, type IndexedDbDatabase, type StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the vector cache of the dense stage; added with database version 3. It is a cache: what
 * it holds can be computed again, so no local data export carries it.
 */
export const vectorStoreDeclaration: StoreDeclaration = { name: "vectors", since: 3 };

/** A stored value that is a usable vector: a non-empty array of finite numbers. Anything else is a damaged entry. */
function vectorOf(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value.every((item) => typeof item === "number" && Number.isFinite(item)) ? (value as number[]) : undefined;
}

/**
 * A vector store in the object store `vectors` of `database`: the vectors by text key, kept as IndexedDB's structured
 * clone. A damaged entry (not a non-empty array of numbers) reads as a vector the store does not hold, so the dense
 * stage embeds it again and the new vector replaces it; a search skips it. Rejects with a `JobRadarError` where the
 * database cannot be opened or written (private mode, blocked site data, full disk).
 */
export function vectorStoreIn(database: IndexedDbDatabase): VectorStore {
  const name = vectorStoreDeclaration.name;
  /** Runs `use` on the object store and waits for the commit; every failure of the database is a `JobRadarError`. */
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
  const read = (keys: readonly string[]) =>
    run("readonly", (store) => {
      const requests = keys.map((key) => store.get(key));
      return () => requests.map((request) => vectorOf(request.result));
    });
  return {
    get: read,
    put: (entries) =>
      run("readwrite", (store) => {
        for (const { key, vector } of entries) store.put([...vector], key);
        return () => undefined;
      }),
    delete: (keys) =>
      run("readwrite", (store) => {
        for (const key of keys) store.delete(key);
        return () => undefined;
      }),
    async search(query, { among, limit }) {
      const keys = [...new Set(among)];
      const vectors = await read(keys);
      const found: VectorEntry[] = [];
      keys.forEach((key, position) => {
        const vector = vectors[position];
        // A vector of another length comes from another model; it cannot be compared with this query.
        if (vector !== undefined && vector.length === query.length) found.push({ key, vector });
      });
      return nearestVectors(query, found, limit);
    },
  };
}
