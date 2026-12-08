import type { Messages } from "../i18n/en.js";
import { SettingRow } from "./SettingRow.js";

interface SettingsDataProps {
  messages: Messages;
  onExport: () => void;
  onImport: (text: string) => void;
  /** Called when a chosen file cannot be read. */
  onImportUnreadable: () => void;
  onReopenSetup: () => void;
}

/** Export and import of the settings file, and the way back to the setup assistant. */
export function SettingsData({ messages, onExport, onImport, onImportUnreadable, onReopenSetup }: SettingsDataProps) {
  const text = messages.setup.settings;
  const dialog = messages.setup.dialog;
  const readFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) file.text().then(onImport, onImportUnreadable);
  };
  return (
    <>
      <SettingRow title={dialog.settingsFileTitle} hint={text.filesHint}>
        <button type="button" onClick={onExport}>
          {text.export}
        </button>
        <label class="file-button">
          {text.import}
          <input type="file" accept="application/json,.json" onChange={readFile} />
        </label>
      </SettingRow>
      <SettingRow title={dialog.setupTitle} hint={dialog.setupHint}>
        <button type="button" onClick={onReopenSetup}>
          {text.reopenSetup}
        </button>
      </SettingRow>
    </>
  );
}
