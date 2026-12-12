import { CRITERIA_MAX_LENGTH } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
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

/** The rating criteria: a short text next to the dataset, saved on request. */
function CriteriaField({ messages, saved, onSave }: { messages: Messages; saved: string; onSave: (text: string) => void }) {
  const text = messages.setup.backup;
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  return (
    <div class="criteria-field">
      <textarea aria-label={text.criteriaLabel} rows={4} maxLength={CRITERIA_MAX_LENGTH} value={draft} onInput={(event) => setDraft((event.currentTarget as HTMLTextAreaElement).value)} />
      <button type="button" disabled={draft === saved} onClick={() => onSave(draft)}>
        {text.criteriaSave}
      </button>
    </div>
  );
}

/** Export and import of all local data, the rating dataset with its criteria, the profile file alone, and the browser's promise to keep the data. */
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
      {backup.hasLabelStore && (
        <>
          <SettingRow title={text.labelsTitle} hint={text.labelsHint}>
            <button type="button" onClick={() => void backup.exportLabels()}>
              {text.labelsExport}
            </button>
            <FileButton label={text.labelsImport} onText={(content) => void backup.importLabels(content)} onUnreadable={backup.importLabelsUnreadable} />
          </SettingRow>
          {backup.criteria !== undefined && (
            <SettingRow title={text.criteriaTitle} hint={text.criteriaHint}>
              <CriteriaField messages={messages} saved={backup.criteria} onSave={(value) => void backup.saveCriteria(value)} />
            </SettingRow>
          )}
        </>
      )}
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
      {backup.persistence !== undefined && <SettingRow title={text.storageTitle} hint={text.storage[backup.persistence]}>{null}</SettingRow>}
    </>
  );
}
