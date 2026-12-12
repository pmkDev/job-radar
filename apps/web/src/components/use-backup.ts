import type { ProfileStore } from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { exportReminderDue, loadLastExport, saveLastExport } from "../export-reminder.js";
import type { Messages } from "../i18n/en.js";
import { exportLocalData, importLocalData } from "../local-data.js";
import { webLocalDataStores } from "../local-data-stores.js";
import { today } from "../marks.js";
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
  customEndpoints: boolean;
  saveFile?: ((name: string, text: string) => void) | undefined;
  now: () => number;
  /** Whether a profile is stored: without one the export reminder stays away. */
  hasProfile: boolean;
  /** Asks the browser to keep the data; without it nothing is asked and no status is shown. */
  requestPersistence?: (() => Promise<PersistentStorage>) | undefined;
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
export function useBackup({ storage, markStore, profileStore, customEndpoints, saveFile, now, hasProfile, requestPersistence, reload }: UseBackupOptions) {
  const stores = useMemo(() => webLocalDataStores({ storage, markStore, profileStore, customEndpoints }), [storage, markStore, profileStore, customEndpoints]);
  const [lastExport, setLastExport] = useState(() => loadLastExport(storage));
  const [notice, setNotice] = useState<{ kind: "info" | "problem"; text: (texts: BackupTexts) => string } | undefined>();
  const [persistence, setPersistence] = useState<PersistentStorage | "pending" | undefined>(requestPersistence ? "pending" : undefined);
  const ask = useRef(requestPersistence);

  useEffect(() => {
    let current = true;
    ask.current?.().then(
      (answer) => current && setPersistence(answer),
      () => current && setPersistence("unsupported"),
    );
    return () => {
      current = false;
    };
  }, []);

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
