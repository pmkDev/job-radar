import type { SourcePlugin } from "@job-radar/core";
import type { ColorSchemeSwitch } from "../color-scheme.js";
import type { Messages } from "../i18n/en.js";
import type { LanguageSwitch } from "../i18n/language.js";
import type { KeyTester } from "../key-tester.js";
import type { Reach } from "../radar.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { SetupAssistant } from "./SetupAssistant.js";
import type { useSetup } from "./use-setup.js";

interface SetupPanelsProps {
  setup: ReturnType<typeof useSetup>;
  plugins: readonly SourcePlugin[];
  messages: Messages;
  testKey: KeyTester;
  /** Adds the companies of a file to the user's list; throws for a file that cannot be imported. */
  onImportCompanies: (text: string) => { added: number; skipped: number };
  language?: LanguageSwitch | undefined;
  colorScheme: ColorSchemeSwitch;
  reach: Reach;
}

/** The setup assistant or the settings, whichever is open. */
export function SetupPanels({ setup, plugins, messages, testKey, onImportCompanies, language, colorScheme, reach }: SetupPanelsProps) {
  if (setup.view === "assistant") {
    return (
      <SetupAssistant
        plugins={plugins}
        messages={messages}
        present={setup.keysSet}
        keys={setup.keys}
        chosen={setup.chosen}
        testKey={testKey}
        onImportCompanies={onImportCompanies}
        onFinish={setup.finishSetup}
        onCancel={setup.cancelSetup}
        reach={reach}
      />
    );
  }
  if (setup.view === "settings") {
    return (
      <SettingsPanel
        plugins={plugins}
        messages={messages}
        settings={setup.settings}
        keysSet={setup.keysSet}
        notice={setup.notice}
        onChange={setup.changeSettings}
        onSaveKey={setup.saveKey}
        onRemoveKey={setup.removeKey}
        onReopenSetup={setup.reopenSetup}
        onExport={setup.exportFile}
        onImport={setup.importFile}
        onImportUnreadable={setup.importUnreadable}
        onClose={setup.close}
        language={language}
        colorScheme={colorScheme}
        reach={reach}
      />
    );
  }
  return null;
}
