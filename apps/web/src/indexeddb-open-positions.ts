import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the open-position history per company board; added with database version 5. It is user data,
 * not a cache: a local data export carries it.
 */
export const openPositionStoreDeclaration: StoreDeclaration = { name: "open-positions", since: 5 };
