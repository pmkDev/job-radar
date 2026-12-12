import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the finished fit explanations by cache key; added with database version 7. A stored
 * explanation is the user's paid-for answer, not a cache that is cheap to rebuild: a local data export carries it.
 */
export const explanationStoreDeclaration: StoreDeclaration = { name: "explanations", since: 7 };
