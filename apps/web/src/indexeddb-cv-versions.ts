import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the saved CV versions; added with database version 12 (11 is taken by the application
 * answers). It is user data, not a cache: a local data export carries it.
 */
export const cvVersionStoreDeclaration: StoreDeclaration = { name: "cv-versions", since: 12 };
