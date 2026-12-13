import type { StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the answers to application questions (each with its versions); added with database
 * version 11. It is user data, not a cache: a local data export carries it.
 */
export const applicationAnswerStoreDeclaration: StoreDeclaration = { name: "application-answers", since: 11 };
