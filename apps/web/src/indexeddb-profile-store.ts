import { applicationAnswerStoreOn, applicationStoreOn, cvVersionStoreOn, explanationStoreOn, labelStoreOn, openPositionStoreOn, profileStoreOn, researchStoreOn, shortlistStoreOn, type ApplicationAnswerStore, type ApplicationStore, type CvVersionStore, type ExplanationStore, type LabelStore, type OpenPositionStore, type ProfileStore, type RerankCache, type ResearchStore, type ShortlistStore, type TelemetryStore, type VectorStore } from "@job-radar/core";
import { indexedDbDatabase, type IndexedDbDatabase, type IndexedDbFactory, type StoreDeclaration } from "./indexeddb-database.js";
import { applicationAnswerStoreDeclaration } from "./indexeddb-application-answers.js";
import { applicationStoreDeclaration } from "./indexeddb-applications.js";
import { documentStoreIn } from "./indexeddb-document-store.js";
import { cvVersionStoreDeclaration } from "./indexeddb-cv-versions.js";
import { explanationStoreDeclaration } from "./indexeddb-explanations.js";
import { openPositionStoreDeclaration } from "./indexeddb-open-positions.js";
import { rerankCacheDeclaration, rerankCacheIn } from "./indexeddb-rerank-cache.js";
import { researchStoreDeclaration } from "./indexeddb-research.js";
import { shortlistStoreDeclaration } from "./indexeddb-shortlists.js";
import { telemetryStoreDeclaration, telemetryStoreIn } from "./indexeddb-telemetry.js";
import { vectorStoreDeclaration, vectorStoreIn } from "./indexeddb-vector-store.js";

/** The object store that holds the profile; declare it in a database that holds more stores. */
export const profileStoreDeclaration: StoreDeclaration = { name: "profile", since: 1 };

/** The object store that holds the labels (the ratings of postings); added with database version 2. */
export const labelStoreDeclaration: StoreDeclaration = { name: "labels", since: 2 };

/**
 * The browser database for what the user owns (the profile, the labels, the open-position history, the applications, the fit explanations, the employer research and the telemetry) and the vector and rerank caches and the shortlists, apart from the
 * cache database so that clearing the cache never touches it. A later store is added to the declarations below
 * with a `since` above every earlier one; see `indexedDbDatabase`.
 */
export function userDataDatabase(factory?: IndexedDbFactory): IndexedDbDatabase {
  return indexedDbDatabase("job-radar-data", [profileStoreDeclaration, labelStoreDeclaration, vectorStoreDeclaration, rerankCacheDeclaration, openPositionStoreDeclaration, applicationStoreDeclaration, telemetryStoreDeclaration, explanationStoreDeclaration, researchStoreDeclaration, shortlistStoreDeclaration, applicationAnswerStoreDeclaration, cvVersionStoreDeclaration], factory);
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

/** The label store in the object store `labels` of `database`. */
export function labelStoreIn(database: IndexedDbDatabase): LabelStore {
  return labelStoreOn(documentStoreIn(database, labelStoreDeclaration.name));
}

/** The label store in the browser's IndexedDB; like the profile it stays in the browser. */
export function indexedDbLabelStore(factory?: IndexedDbFactory): LabelStore {
  return labelStoreIn(userDataDatabase(factory));
}

/** The vector store of the dense stage in the object store `vectors` of the browser's IndexedDB: a cache that stays in the browser and is no part of a data export. */
export function indexedDbVectorStore(factory?: IndexedDbFactory): VectorStore {
  return vectorStoreIn(userDataDatabase(factory));
}

/** The rerank cache of the reranking stage in the object store `rerank-results` of the browser's IndexedDB: a cache that stays in the browser and is no part of a data export. */
export function indexedDbRerankCache(factory?: IndexedDbFactory): RerankCache {
  return rerankCacheIn(userDataDatabase(factory));
}

/** The open-position history in the object store `open-positions` of `database`. */
export function openPositionStoreIn(database: IndexedDbDatabase): OpenPositionStore {
  return openPositionStoreOn(documentStoreIn(database, openPositionStoreDeclaration.name));
}

/** The open-position history in the browser's IndexedDB; like the profile it stays in the browser and is part of a data export. */
export function indexedDbOpenPositionStore(factory?: IndexedDbFactory): OpenPositionStore {
  return openPositionStoreIn(userDataDatabase(factory));
}

/** The applications in the object store `applications` of `database`. */
export function applicationStoreIn(database: IndexedDbDatabase): ApplicationStore {
  return applicationStoreOn(documentStoreIn(database, applicationStoreDeclaration.name));
}

/** The applications in the browser's IndexedDB; like the profile they stay in the browser and are part of a data export. */
export function indexedDbApplicationStore(factory?: IndexedDbFactory): ApplicationStore {
  return applicationStoreIn(userDataDatabase(factory));
}

/** The saved CV versions in the object store `cv-versions` of `database`. */
export function cvVersionStoreIn(database: IndexedDbDatabase): CvVersionStore {
  return cvVersionStoreOn(documentStoreIn(database, cvVersionStoreDeclaration.name));
}

/** The CV versions in the browser's IndexedDB; like the profile they stay in the browser and are part of a data export. They hold no key. */
export function indexedDbCvVersionStore(factory?: IndexedDbFactory): CvVersionStore {
  return cvVersionStoreIn(userDataDatabase(factory));
}

/** The fit explanations in the object store `explanations` of `database`. */
export function explanationStoreIn(database: IndexedDbDatabase): ExplanationStore {
  return explanationStoreOn(documentStoreIn(database, explanationStoreDeclaration.name));
}

/** The answer store on a database that has the object store `application-answers`. */
export function applicationAnswerStoreIn(database: IndexedDbDatabase): ApplicationAnswerStore {
  return applicationAnswerStoreOn(documentStoreIn(database, applicationAnswerStoreDeclaration.name));
}

/** The answers to application questions in the browser's IndexedDB; like the profile they stay in the browser and are part of a data export. */
export function indexedDbApplicationAnswerStore(factory?: IndexedDbFactory): ApplicationAnswerStore {
  return applicationAnswerStoreIn(userDataDatabase(factory));
}

/** The fit explanations in the browser's IndexedDB; like the profile they stay in the browser and are part of a data export. */
export function indexedDbExplanationStore(factory?: IndexedDbFactory): ExplanationStore {
  return explanationStoreIn(userDataDatabase(factory));
}

/** The telemetry records in the browser's IndexedDB; like the profile they stay in the browser, are never sent anywhere and are part of a data export. */
export function indexedDbTelemetryStore(factory?: IndexedDbFactory): TelemetryStore {
  return telemetryStoreIn(userDataDatabase(factory));
}

/** The employer research in the object store `employer-research` of `database`. */
export function researchStoreIn(database: IndexedDbDatabase): ResearchStore {
  return researchStoreOn(documentStoreIn(database, researchStoreDeclaration.name));
}

/** The employer research in the browser's IndexedDB; like the profile it stays in the browser and is part of a data export. It holds no key. */
export function indexedDbResearchStore(factory?: IndexedDbFactory): ResearchStore {
  return researchStoreIn(userDataDatabase(factory));
}

/** The shortlists in the object store `shortlists` of `database`. */
export function shortlistStoreIn(database: IndexedDbDatabase): ShortlistStore {
  return shortlistStoreOn(documentStoreIn(database, shortlistStoreDeclaration.name));
}

/** The last shortlist of each variant in the browser's IndexedDB: a result that stays in the browser and is no part of a data export. */
export function indexedDbShortlistStore(factory?: IndexedDbFactory): ShortlistStore {
  return shortlistStoreIn(userDataDatabase(factory));
}
