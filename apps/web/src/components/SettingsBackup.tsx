import type { Messages } from "../i18n/en.js";
import { SettingRow } from "./SettingRow.js";
import type { Backup } from "./use-backup.js";

interface SettingsBackupProps {
  messages: Messages;
  backup: Backup;
}

/** A file button: reads the chosen file as text and passes it on, or reports that it could not be read. */
function FileButton({ label, onText, onUnreadable }: { label: string; onText: (text: string) => void; onUnreadable: () => void }) {
  const readFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) file.text().then(onText, onUnreadable);
  };
  return (
    <label class="file-button">
      {label}
      <input type="file" accept="application/json,.json" onChange={readFile} />
    </label>
  );
}

/** Export and import of all local data, the profile file alone, and the browser's promise to keep the data. */
export function SettingsBackup({ messages, backup }: SettingsBackupProps) {
  const text = messages.setup.backup;
  const { notice } = backup;
  return (
    <>
      <SettingRow title={text.title} hint={text.hint}>
        <button type="button" onClick={() => void backup.exportAll()}>
          {text.export}
        </button>
        <FileButton label={text.import} onText={(content) => void backup.importAll(content)} onUnreadable={backup.importUnreadable} />
      </SettingRow>
      {backup.hasProfileStore && (
        <SettingRow title={text.profileTitle} hint={text.profileHint}>
          <button type="button" onClick={() => void backup.exportProfile()}>
            {text.profileExport}
          </button>
          <FileButton label={text.profileImport} onText={(content) => void backup.importProfile(content)} onUnreadable={backup.importProfileUnreadable} />
        </SettingRow>
      )}
      {notice && (
        <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
          {notice.text(text)}
        </p>
      )}
      {backup.restored && (
        <p class="notice" role="status">
          {text.reloadHint}{" "}
          <button type="button" onClick={backup.reload}>
            {text.reload}
          </button>
        </p>
      )}
      {backup.persistence !== undefined && <SettingRow title={text.storageTitle} hint={text.storage[backup.persistence]}>{null}</SettingRow>}
    </>
  );
}
