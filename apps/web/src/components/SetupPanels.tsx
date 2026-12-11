import type { SourcePlugin } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { KeyTester } from "../key-tester.js";
import type { Reach } from "../radar.js";
import { SetupAssistant } from "./SetupAssistant.js";
import type { useSetup } from "./use-setup.js";

interface SetupPanelsProps {
  setup: ReturnType<typeof useSetup>;
  plugins: readonly SourcePlugin[];
  messages: Messages;
  testKey: KeyTester;
  /** Adds the companies of a file to the user's list; throws for a file that cannot be imported. */
  onImportCompanies: (text: string) => { added: number; skipped: number };
  reach: Reach;
}

/** The setup assistant, while it is open. */
export function SetupPanels({ setup, plugins, messages, testKey, onImportCompanies, reach }: SetupPanelsProps) {
  if (setup.view !== "assistant") return null;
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
      aiProviders={setup.aiProviders}
      testAiKey={setup.testAiKey}
      aiRemembered={setup.ai.remembered}
      aiTasksChanged={setup.aiTasks.changed}
    />
  );
}
