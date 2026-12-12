import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the applications (a frozen posting, the variant, the dated events); added with database
 * version 6. It is user data, not a cache: a local data export carries it.
 */
export const applicationStoreDeclaration: StoreDeclaration = { name: "applications", since: 6 };
