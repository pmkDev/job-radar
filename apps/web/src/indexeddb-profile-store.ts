import { profileStoreOn, type ProfileStore } from "@job-radar/core";
import { indexedDbDatabase, type IndexedDbDatabase, type IndexedDbFactory, type StoreDeclaration } from "./indexeddb-database.js";
import { documentStoreIn } from "./indexeddb-document-store.js";

/** The object store that holds the profile; declare it in a database that holds more stores. */
export const profileStoreDeclaration: StoreDeclaration = { name: "profile", since: 1 };

/**
 * The browser database for what the user owns (the profile now; labels, applications and telemetry later), apart from the
 * cache database so that clearing the cache never touches it. A later store is added to the declarations below
 * with a `since` above every earlier one; see `indexedDbDatabase`.
 */
export function userDataDatabase(factory?: IndexedDbFactory): IndexedDbDatabase {
  return indexedDbDatabase("job-radar-data", [profileStoreDeclaration], factory);
}

/** The profile store in the object store `profile` of `database`. */
export function profileStoreIn(database: IndexedDbDatabase): ProfileStore {
  return profileStoreOn(documentStoreIn(database, profileStoreDeclaration.name));
}

/**
 * The profile store in the browser's IndexedDB. The profile stays in the browser: this module uses no network, no
 * `localStorage` and so never the key entry.
 */
export function indexedDbProfileStore(factory?: IndexedDbFactory): ProfileStore {
  return profileStoreIn(userDataDatabase(factory));
}
