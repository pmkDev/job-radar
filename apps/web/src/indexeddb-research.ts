import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the finished employer research by company; added with database version 9. A stored result
 * is the user's paid-for answer with its sources, not a cache that is cheap to rebuild: a local data export carries it.
 */
export const researchStoreDeclaration: StoreDeclaration = { name: "employer-research", since: 9 };
