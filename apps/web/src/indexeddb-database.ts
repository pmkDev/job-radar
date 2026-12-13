import { JobRadarError } from "@job-radar/core";

/** An object store of a database: its name and the database version that first has it. */
export interface StoreDeclaration {
  readonly name: string;
  /** The database version that introduces the store; a positive whole number. A store added later needs a version above every earlier one. */
  readonly since: number;
}

/** A transaction on one object store, with that store. */
export interface StoreTransaction {
  readonly transaction: IDBTransaction;
  readonly store: IDBObjectStore;
}

/** One browser database with several named object stores. */
export interface IndexedDbDatabase {
  /** Starts a transaction on the store `store`, which the database declares; opens the database first if needed. */
  transaction(store: string, mode: IDBTransactionMode): Promise<StoreTransaction>;
}

/** The part of IndexedDB the database uses. */
export type IndexedDbFactory = Pick<IDBFactory, "open">;

/** The browser's IndexedDB, or undefined where it has none. */
function browserIndexedDb(): IndexedDbFactory | undefined {
  return typeof indexedDB === "undefined" ? undefined : indexedDB;
}

/** Resolves when the transaction has committed and rejects when it fails or aborts. */
export function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

function databaseVersion(stores: readonly StoreDeclaration[]): number {
  if (stores.length === 0) throw new JobRadarError("INVALID_CONFIG", "A database needs at least one store");
  const seen = new Set<string>();
  for (const { name, since } of stores) {
    if (seen.has(name)) throw new JobRadarError("INVALID_CONFIG", `Store ${name} is declared twice`);
    seen.add(name);
    if (!Number.isInteger(since) || since < 1) {
      throw new JobRadarError("INVALID_CONFIG", `Store ${name} has no valid version to start with`);
    }
  }
  return Math.max(...stores.map(({ since }) => since));
}

/**
 * Opens the database at the highest declared version and creates the declared stores it lacks, so an
 * upgrade from an older version keeps the stores and entries it has. `onClosed` is called when the
 * connection closes because another tab opens a newer version. An open that is blocked fails at
 * once; should it succeed later, it is closed again.
 */
function openDatabase(
  name: string,
  stores: readonly StoreDeclaration[],
  version: number,
  factory: IndexedDbFactory | undefined,
  onClosed: () => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new DOMException("IndexedDB is not available", "NotSupportedError"));
      return;
    }
    let blocked = false;
    const request = factory.open(name, version);
    request.onupgradeneeded = () => {
      const { result: database } = request;
      for (const { name: store } of stores) {
        if (!database.objectStoreNames.contains(store)) database.createObjectStore(store);
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      const missing = stores.find(({ name: store }) => !database.objectStoreNames.contains(store));
      if (missing) {
        database.close();
        reject(new JobRadarError("INVALID_CONFIG", `Store ${missing.name} is missing in database ${name}: declare it with a version above ${database.version}`));
        return;
      }
      database.onversionchange = () => {
        // Another tab that opens a newer version must not wait for this one.
        database.close();
        onClosed();
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new DOMException(`IndexedDB database ${name} is blocked`, "AbortError"));
    };
  });
}

/**
 * A browser database `name` with the declared stores, opened on first use. One database name has one
 * list of declarations that holds every store of the database: opening it with fewer or older ones
 * than are on disk fails with a version error. It fails where IndexedDB is missing or blocked (private
 * mode, blocked site data). After a failed or closed connection, the next call opens the database again.
 */
export function indexedDbDatabase(
  name: string,
  stores: readonly StoreDeclaration[],
  factory: IndexedDbFactory | undefined = browserIndexedDb(),
): IndexedDbDatabase {
  const version = databaseVersion(stores);
  let opening: Promise<IDBDatabase> | undefined;
  const database = () => {
    if (!opening) {
      const forget = () => {
        if (opening === attempt) opening = undefined;
      };
      const attempt = openDatabase(name, stores, version, factory, forget);
      opening = attempt;
      attempt.catch(forget);
    }
    return opening;
  };
  return {
    async transaction(store, mode) {
      if (!stores.some((declared) => declared.name === store)) {
        throw new JobRadarError("INVALID_CONFIG", `Store ${store} is not declared for database ${name}`);
      }
      const transaction = (await database()).transaction(store, mode);
      return { transaction, store: transaction.objectStore(store) };
    },
  };
}
