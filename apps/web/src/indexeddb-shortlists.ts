import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the last shortlist of each role variant, one document per variant; added with database
 * version 10. A shortlist can be computed again, so no local data export carries it.
 */
export const shortlistStoreDeclaration: StoreDeclaration = { name: "shortlists", since: 10 };
