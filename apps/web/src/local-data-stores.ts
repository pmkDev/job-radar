import { JobRadarError, parseApplicationAnswerDataset, parseApplicationDataset, parseCvVersionDataset, parseDemotionPatterns, parseExplanationDataset, parseLabelDataset, parseOpenPositionDataset, parseResearchDataset, parseRiskWeights, parseTelemetryDataset, type ApplicationAnswerStore, type ApplicationStore, type CvVersionStore, type ExplanationStore, type LabelStore, type OpenPositionStore, type ProfileStore, type ResearchStore, type TelemetryStore } from "@job-radar/core";
import { parseCompanyList } from "@job-radar/sources";
import { AI_ENDPOINTS_STORAGE_KEY, loadAiEndpoints, saveAiEndpoints } from "./ai-endpoints.js";
import { AI_TASKS_STORAGE_KEY, loadAiTaskSettings, saveAiTaskSettings } from "./ai-task-settings.js";
import { loadCompanies, saveCompanies } from "./company-store.js";
import { loadDemotionPatterns, saveDemotionPatterns } from "./demotion-pattern-store.js";
import { loadIgnoredSuggestions, parseIgnoredSuggestions, saveIgnoredSuggestions } from "./ignored-suggestion-store.js";
import { localDataStore, type LocalDataStore } from "./local-data.js";
import { parseMarks, serializeMarks } from "./marks.js";
import type { MarkStore } from "./marks-store.js";
import { parseProfileData } from "./profile-file.js";
import { loadRiskWeights, RISK_WEIGHTS_STORAGE_KEY, saveRiskWeights } from "./risk-weights-store.js";
import { loadRadarSettings, saveRadarSettings, SETTINGS_STORAGE_KEY } from "./radar-settings.js";
import { loadViewSettings, saveViewSettings, VIEW_STORAGE_KEY, type KeyValueStore } from "./view-settings.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A storage in memory, to run a loader over data that is not in the browser's storage yet. */
function scratch(key: string, data: unknown): KeyValueStore {
  const values = new Map([[key, JSON.stringify(data)]]);
  return { getItem: (name) => values.get(name) ?? null, setItem: (name, value) => void values.set(name, value) };
}

/** The path of the first place where `data` differs from what the loader made of it, or undefined when they are equal. */
function firstDifference(data: unknown, loaded: unknown, path: string): string | undefined {
  if (Array.isArray(data) || Array.isArray(loaded)) {
    if (!Array.isArray(data) || !Array.isArray(loaded) || data.length !== loaded.length) return path;
    for (const [index, item] of data.entries()) {
      const difference = firstDifference(item, loaded[index], `${path}[${index}]`);
      if (difference !== undefined) return difference;
    }
    return undefined;
  }
  if (isRecord(data) && isRecord(loaded)) {
    for (const key of new Set([...Object.keys(data), ...Object.keys(loaded)])) {
      const inBoth = key in data && key in loaded;
      const difference = inBoth ? firstDifference(data[key], loaded[key], `${path}.${key}`) : `${path}.${key}`;
      if (difference !== undefined) return difference;
    }
    return undefined;
  }
  return Object.is(data, loaded) ? undefined : path;
}

/**
 * Data kept as one JSON entry of the browser's `localStorage`, read and checked by the loader of its module. The loader
 * is the allowlist: what it does not know (a field a careless writer left in the entry) never reaches the file. On start
 * the loader falls back to its default for whatever it cannot use; an import is stricter: a file is rejected when the
 * loader would change any part of the section (a missing, unknown or invalid field), so that a damaged or hand-edited
 * file never silently resets settings. `strictLoad` is the loader the check runs with, where it differs from `load`.
 */
function storageEntry<T>(
  id: string,
  key: string,
  storage: KeyValueStore | undefined,
  load: (from: KeyValueStore | undefined) => T,
  save: (to: KeyValueStore | undefined, data: T) => unknown,
  strictLoad: (from: KeyValueStore | undefined) => T = load,
): LocalDataStore {
  return localDataStore<T>({
    id,
    async read() {
      return storage?.getItem(key) == null ? undefined : load(storage);
    },
    parse(data) {
      if (!isRecord(data)) throw new JobRadarError("INVALID_CONFIG", "Expected an object");
      const problem = firstDifference(data, strictLoad(scratch(key, data)), "section");
      if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `A value is missing, unknown or invalid at ${problem}`);
      return load(scratch(key, data));
    },
    async write(data) {
      if (!storage) throw new JobRadarError("INVALID_CONFIG", "Browser storage is not available");
      if (save(storage, data) === false) throw new JobRadarError("INVALID_CONFIG", "Browser storage is not available or full");
    },
  });
}

/** What the local data stores are made of. */
export interface LocalDataSources {
  /** The browser's storage, which holds the settings, the view, the AI task settings and the company list. */
  storage: KeyValueStore | undefined;
  markStore: MarkStore;
  /** Without it the export has no profile. */
  profileStore?: ProfileStore | undefined;
  /** Without it the export has no ratings and no rating criteria. */
  labelStore?: LabelStore | undefined;
  /** Without it the export has no open-position history. */
  openPositionStore?: OpenPositionStore | undefined;
  /** Without it the export has no applications. */
  applicationStore?: ApplicationStore | undefined;
  /** Without it the export has no CV versions. */
  cvVersionStore?: CvVersionStore | undefined;
  /** Without it the export has no application answers. */
  answerStore?: ApplicationAnswerStore | undefined;
  /** Without it the export has no fit explanations. */
  explanationStore?: ExplanationStore | undefined;
  /** Without it the export has no employer research. */
  researchStore?: ResearchStore | undefined;
  /** Without it the export has no telemetry. */
  telemetryStore?: TelemetryStore | undefined;
  /** Whether a custom AI endpoint is allowed here (the local web app); on the published page none is kept. */
  customEndpoints?: boolean;
  /** The AI endpoints of a self-hosted build, kept besides the fixed ones. */
  allowedEndpoints?: readonly string[];
}

/**
 * Every local store of the web app that an export carries: the profile with its variants, the ratings with their criteria, the open-position history, the applications, the saved CV versions, the demotion patterns, the fit explanations, the employer research, the risk weights, the telemetry, marks, view settings, source
 * settings, AI task settings, custom AI endpoints and the company list. The API keys (source keys and AI keys) are no
 * store and never part of it. A store a later spec adds is registered by adding it here; the file's structure stays.
 */
export function webLocalDataStores({ storage, markStore, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, customEndpoints = false, allowedEndpoints = [] }: LocalDataSources): LocalDataStore[] {
  const stores: LocalDataStore[] = [];
  if (profileStore) {
    stores.push(
      localDataStore({
        id: "profile",
        read: () => profileStore.load(),
        parse: parseProfileData,
        write: async (profile) => void (await profileStore.replace(profile)),
      }),
    );
  }
  if (labelStore) {
    // The section is the dataset file of the labels: the same versioned schema the dataset export writes and the evaluation reads.
    stores.push(
      localDataStore({
        id: "labels",
        async read() {
          const dataset = await labelStore.dataset();
          return dataset.labels.length === 0 && dataset.criteria === "" ? undefined : dataset;
        },
        parse: parseLabelDataset,
        write: (dataset) => labelStore.replaceDataset(dataset),
      }),
    );
  }
  if (openPositionStore) {
    // Company identities, days and counts only: no names beyond the identities and no keys.
    stores.push(
      localDataStore({
        id: "open-positions",
        async read() {
          const history = await openPositionStore.dataset();
          return history.companies.length === 0 ? undefined : history;
        },
        parse: parseOpenPositionDataset,
        write: (history) => openPositionStore.replaceDataset(history),
      }),
    );
  }
  if (applicationStore) {
    // Frozen postings with their texts, dates, notes and events: personal, so only the backup file ever carries them.
    stores.push(
      localDataStore({
        id: "applications",
        async read() {
          const dataset = await applicationStore.dataset();
          return dataset.applications.length === 0 ? undefined : dataset;
        },
        parse: parseApplicationDataset,
        write: (dataset) => applicationStore.replaceDataset(dataset),
      }),
    );
  }
  if (applicationStore) {
    // The user's requirement patterns that demote a posting: kept with the applications they come from. An import checks every entry before it replaces the list.
    stores.push(
      localDataStore({
        id: "demotion-patterns",
        async read() {
          const { list, problem } = loadDemotionPatterns(storage);
          if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `The demotion patterns cannot be read: ${problem}`);
          return list;
        },
        parse: parseDemotionPatterns,
        write: async (list) => saveDemotionPatterns(storage, list),
      }),
    );
  }
  if (applicationStore) {
    // The suggested patterns the user ignored (their patterns, nothing else), so that an ignored suggestion does not return after a restore.
    stores.push(
      localDataStore({
        id: "ignored-pattern-suggestions",
        async read() {
          const { keys, problem } = loadIgnoredSuggestions(storage);
          if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `The ignored suggestions cannot be read: ${problem}`);
          return keys.length === 0 ? undefined : keys;
        },
        parse: parseIgnoredSuggestions,
        write: async (keys) => saveIgnoredSuggestions(storage, keys),
      }),
    );
  }
  if (cvVersionStore) {
    // Saved CVs: the profile's name and contact, the lines written for a posting and the lines the user confirmed. Personal, so only the backup file ever carries them; never a key.
    stores.push(
      localDataStore({
        id: "cv-versions",
        async read() {
          const dataset = await cvVersionStore.dataset();
          return dataset.versions.length === 0 ? undefined : dataset;
        },
        parse: parseCvVersionDataset,
        write: (dataset) => cvVersionStore.replaceDataset(dataset),
      }),
    );
  }
  if (answerStore) {
    // Answers to application questions: the pasted question, the drafted sentences with the profile facts they rest on, and every edit. Personal, so only the backup file ever carries them. An import checks every answer before it replaces the stored ones.
    stores.push(
      localDataStore({
        id: "application-answers",
        async read() {
          const dataset = await answerStore.dataset();
          return dataset.answers.length === 0 ? undefined : dataset;
        },
        parse: parseApplicationAnswerDataset,
        write: (dataset) => answerStore.replaceDataset(dataset),
      }),
    );
  }
  if (explanationStore) {
    // Finished explanations with the quotes of postings and the facts of the profile they rely on: personal, so only the backup file ever carries them.
    stores.push(
      localDataStore({
        id: "explanations",
        async read() {
          const dataset = await explanationStore.dataset();
          return dataset.explanations.length === 0 ? undefined : dataset;
        },
        parse: parseExplanationDataset,
        write: (dataset) => explanationStore.replaceDataset(dataset),
      }),
    );
  }
  if (researchStore) {
    // Finished employer research: company names, findings and the cited sources (link, quoted text, day), never a key. An import checks every entry before it replaces the stored results.
    stores.push(
      localDataStore({
        id: "employer-research",
        async read() {
          const dataset = await researchStore.dataset();
          return dataset.research.length === 0 ? undefined : dataset;
        },
        parse: parseResearchDataset,
        write: (dataset) => researchStore.replaceDataset(dataset),
      }),
    );
  }
  stores.push(
    // The user's weight table of the employer risk: a section only while one is stored (an untouched table is the default and is not exported).
    localDataStore({
      id: "risk-weights",
      async read() {
        if (storage?.getItem(RISK_WEIGHTS_STORAGE_KEY) == null) return undefined;
        const { table, problem } = loadRiskWeights(storage);
        if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `The risk weights cannot be read: ${problem}`);
        return table;
      },
      parse: parseRiskWeights,
      write: async (table) => saveRiskWeights(storage, table),
    }),
  );
  if (telemetryStore) {
    // One record per AI call: names, numbers and versions only, never a prompt, an answer or a key. The section is read back field by field, so the import replaces all records or none.
    stores.push(
      localDataStore({
        id: "telemetry",
        async read() {
          const dataset = await telemetryStore.dataset();
          return dataset.records.length === 0 ? undefined : dataset;
        },
        parse: parseTelemetryDataset,
        write: (dataset) => telemetryStore.replaceDataset(dataset),
      }),
    );
  }
  stores.push(
    localDataStore({
      id: "marks",
      async read() {
        const marks = await markStore.load();
        return marks.marks.length === 0 ? undefined : marks;
      },
      parse: (data) => parseMarks(JSON.stringify(data)),
      write: (marks) => markStore.save(marks),
    }),
    storageEntry("view", VIEW_STORAGE_KEY, storage, loadViewSettings, saveViewSettings),
    storageEntry("settings", SETTINGS_STORAGE_KEY, storage, loadRadarSettings, saveRadarSettings),
    storageEntry("ai-tasks", AI_TASKS_STORAGE_KEY, storage, loadAiTaskSettings, saveAiTaskSettings),
    storageEntry("ai-endpoints", AI_ENDPOINTS_STORAGE_KEY, storage, (from) => loadAiEndpoints(from, customEndpoints, allowedEndpoints), saveAiEndpoints, (from) => loadAiEndpoints(from, true)),
    localDataStore({
      id: "companies",
      async read() {
        const { list, problem } = loadCompanies(storage);
        if (problem !== undefined) throw new JobRadarError("INVALID_CONFIG", `The company list cannot be read: ${problem}`);
        return list;
      },
      parse: parseCompanyList,
      write: async (list) => saveCompanies(storage, list),
    }),
  );
  return stores;
}
