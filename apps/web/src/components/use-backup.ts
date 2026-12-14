import { parseLabelDatasetText, serializeLabelDataset, today, type ApplicationAnswerStore, type ApplicationStore, type CvVersionStore, type ExplanationStore, type LabelStore, type OpenPositionStore, type ProfileStore, type ResearchStore, type TelemetryStore } from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { exportReminderDue, loadLastExport, saveLastExport } from "../export-reminder.js";
import type { Messages } from "../i18n/en.js";
import { exportLocalData, importLocalData } from "../local-data.js";
import { webLocalDataStores } from "../local-data-stores.js";
import type { MarkStore } from "../marks-store.js";
import type { PersistentStorage } from "../persistent-storage.js";
import { exportProfileFile, parseProfileFile } from "../profile-file.js";
import type { KeyValueStore } from "../view-settings.js";

const DAY_MS = 86_400_000;

type BackupTexts = Messages["setup"]["backup"];

interface UseBackupOptions {
  storage: KeyValueStore | undefined;
  markStore: MarkStore;
  profileStore?: ProfileStore | undefined;
  /** Where the ratings and their criteria are kept; without it the export has none and the dataset rows stay away. */
  labelStore?: LabelStore | undefined;
  /** Where the open-position history is kept; without it the export has none. */
  openPositionStore?: OpenPositionStore | undefined;
  /** Where the applications are kept; without it the export has none. */
  applicationStore?: ApplicationStore | undefined;
  /** Where the CV versions are kept; without it the export has none. */
  cvVersionStore?: CvVersionStore | undefined;
  /** Where the application answers are kept; without it the export has none. */
  answerStore?: ApplicationAnswerStore | undefined;
  /** Where the fit explanations are kept; without it the export has none. */
  explanationStore?: ExplanationStore | undefined;
  /** Where the employer research is kept; without it the export has none. */
  researchStore?: ResearchStore | undefined;
  /** Where the telemetry records are kept; without it the export has none. */
  telemetryStore?: TelemetryStore | undefined;
  customEndpoints: boolean;
  saveFile?: ((name: string, text: string) => void) | undefined;
  now: () => number;
  /** Whether a profile is stored: without one the export reminder stays away. */
  hasProfile: boolean;
  /** Asks the browser to keep the data; without it nothing is asked and no status is shown. */
  requestPersistence?: (() => Promise<PersistentStorage>) | undefined;
  /** True once the radar has loaded for the first time: the browser is asked to keep the data then, not on first paint. */
  ready?: boolean | undefined;
  /** Reloads the page right after a restore, so that the app starts from the restored data and does not overwrite it; defaults to the browser's reload. */
  reload?: (() => void) | undefined;
}

/** What the backup rows and the reminder show and do. */
export type Backup = ReturnType<typeof useBackup>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Export and import of all local data and of the profile alone, the browser's promise to keep the data, and the reminder
 * to export. The notice keeps how to word itself, not the words, so that it follows a switch of the language.
 */
export function useBackup({ storage, markStore, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, customEndpoints, saveFile, now, hasProfile, requestPersistence, ready = true, reload }: UseBackupOptions) {
  const stores = useMemo(() => webLocalDataStores({ storage, markStore, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, customEndpoints }), [storage, markStore, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, customEndpoints]);
  const [lastExport, setLastExport] = useState(() => loadLastExport(storage));
  const [notice, setNotice] = useState<{ kind: "info" | "problem"; text: (texts: BackupTexts) => string } | undefined>();
  const [persistence, setPersistence] = useState<PersistentStorage | "pending" | undefined>(requestPersistence ? "pending" : undefined);
  const ask = useRef(requestPersistence);
  // The saved criteria, once read; undefined while they are not read or cannot be.
  const [criteria, setCriteria] = useState<string | undefined>();

  useEffect(() => {
    setCriteria(undefined);
    if (!labelStore) return;
    let current = true;
    labelStore.criteria().then(
      (saved) => current && setCriteria(saved),
      (error: unknown) => current && setNotice({ kind: "problem", text: (t) => t.criteriaUnreadable(messageOf(error)) }),
    );
    return () => {
      current = false;
    };
  }, [labelStore]);

  // Asked once, after the first successful load; a later load does not ask again.
  useEffect(() => {
    if (!ready) return;
    let current = true;
    ask.current?.().then(
      (answer) => current && setPersistence(answer),
      () => current && setPersistence("unsupported"),
    );
    return () => {
      current = false;
    };
  }, [ready]);

  const info = (text: (texts: BackupTexts) => string) => setNotice({ kind: "info", text });
  const problem = (text: (texts: BackupTexts) => string) => setNotice({ kind: "problem", text });

  /** Starts the app again from the stored data after a restore. */
  const restart = reload ?? (() => window.location.reload());
  const reminderDue = exportReminderDue({ hasProfile, lastExport, now: now() });
  return {
    persistence,
    notice,
    reminder: reminderDue ? { days: lastExport === undefined ? undefined : Math.floor((now() - lastExport) / DAY_MS) } : undefined,
    hasProfileStore: profileStore !== undefined,
    hasLabelStore: labelStore !== undefined,
    /** The saved rating criteria; undefined while they are not read or cannot be read, so that the field is not edited over unread text. */
    criteria,
    async saveCriteria(text: string) {
      if (!labelStore) return;
      try {
        await labelStore.setCriteria(text);
        setCriteria(text);
        info((t) => t.criteriaSaved);
      } catch (error) {
        problem((t) => t.criteriaFailed(messageOf(error)));
      }
    },
    async exportLabels() {
      if (!saveFile || !labelStore) return problem((t) => t.labelsExportFailed(t.noFiles));
      try {
        const dataset = await labelStore.dataset();
        const name = `job-radar-labels-${today(now())}.json`;
        saveFile(name, serializeLabelDataset(dataset));
        info((t) => t.labelsExported(name, dataset.labels.length));
      } catch (error) {
        problem((t) => t.labelsExportFailed(messageOf(error)));
      }
    },
    async importLabels(text: string) {
      if (!labelStore) return;
      let dataset;
      try {
        // Checked as a whole before the store changes: a file that is invalid or of another version leaves the ratings as they are.
        dataset = parseLabelDatasetText(text);
      } catch (error) {
        return problem((t) => t.labelsImportFailed(messageOf(error)));
      }
      try {
        await labelStore.replaceDataset(dataset);
      } catch (error) {
        return problem((t) => t.labelsImportWriteFailed(messageOf(error)));
      }
      info((t) => t.labelsImported(dataset.labels.length));
      // The list holds the ratings in memory and would write over the imported ones.
      restart();
    },
    importLabelsUnreadable: () => problem((t) => t.labelsImportFailed(t.fileUnreadable)),
    async exportAll() {
      if (!saveFile) return problem((t) => t.exportFailed(t.noFiles));
      try {
        const time = now();
        const name = `job-radar-export-${today(time)}.json`;
        saveFile(name, await exportLocalData(stores, time));
        saveLastExport(storage, time);
        setLastExport(time);
        info((t) => t.exported(name));
      } catch (error) {
        problem((t) => t.exportFailed(messageOf(error)));
      }
    },
    async importAll(text: string) {
      try {
        const result = await importLocalData(stores, text);
        info((t) => t.imported(result.restored, result.ignored));
        // The app holds settings, marks and the company list in memory and would write them over the restored data.
        if (result.restored.length > 0) restart();
      } catch (error) {
        problem((t) => t.importFailed(messageOf(error)));
      }
    },
    importUnreadable: () => problem((t) => t.importFailed(t.fileUnreadable)),
    async exportProfile() {
      if (!saveFile || !profileStore) return problem((t) => t.exportFailed(t.noFiles));
      try {
        const profile = await profileStore.load();
        if (!profile) return problem((t) => t.noProfile);
        saveFile("profile.local.json", exportProfileFile(profile));
        info((t) => t.profileSaved("profile.local.json"));
      } catch (error) {
        problem((t) => t.exportFailed(messageOf(error)));
      }
    },
    async importProfile(text: string) {
      if (!profileStore) return;
      try {
        await profileStore.replace(parseProfileFile(text));
        info((t) => t.profileLoaded);
        restart();
      } catch (error) {
        problem((t) => t.profileFailed(messageOf(error)));
      }
    },
    importProfileUnreadable: () => problem((t) => t.profileFailed(t.fileUnreadable)),
  };
}
