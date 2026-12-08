import type { KeyOutcome } from "@job-radar/core";
import { formatsFor } from "./formats.js";

const formats = formatsFor("en");

/** English texts of the setup assistant and the settings. */
export const enSetup = {
  settingsOpen: "Settings",
  assistant: {
    title: "Setup",
    badge: "One-time setup",
    intro: "Choose where jobs come from and add the API keys some sources need. Keys stay in this browser: they are never exported, cached or sent anywhere but to their source.",
    moveHint: "To move your settings to another device, export them in Settings and import the file there. The file holds page limits and maximum ages; API keys are never exported, so enter them again on the other device.",
    sourcesTitle: "Sources",
    sourcesHint: "Official sources are on. Unofficial ones are off because they use an API that may change or stop working.",
    unofficial: "unofficial",
    notInBrowser: "Needs the desktop app: browsers cannot call this source.",
    chooseOne: "Choose at least one source.",
    next: "Continue",
    cancel: "Skip setup",
    keyOptional: "optional",
    howToGet: "How to get it",
    alreadySet: "A key is saved. Leave the field empty to keep it.",
    test: "Test and save",
    skip: "Skip",
    skipKeep: "Keep the saved key",
    testing: "Testing the key …",
    testFailed: (message: string) => `The test failed: ${message}`,
    testFailedUnknown: "The test request could not be sent.",
    retry: "Try again",
    keepAnyway: "Save anyway",
    companiesTitle: "Your companies",
    companiesHint: "Optional: import a company list in the format of the CLI's companies.json. Your list stays in this browser.",
    companiesImport: "Import a list",
    companiesSkip: "Skip",
    companiesFailed: (message: string) => `The file could not be imported: ${message}`,
    summaryTitle: "Summary",
    sourcesLine: (labels: readonly string[]) => `Sources: ${labels.length > 0 ? labels.join(", ") : "none"}`,
    keyResult: (outcome: KeyOutcome) => {
      const { label, result, tested } = outcome;
      if (result === "kept") return `${label}: skipped, the saved key is kept`;
      if (result === "skipped") return `${label}: skipped`;
      if (tested === "works") return `${label}: saved, the test request worked`;
      if (tested === "failed") return `${label}: saved, not confirmed by a test`;
      return `${label}: saved, could not be tested here`;
    },
    companiesResult: (imported: { added: number; skipped: number } | undefined) =>
      imported ? `Companies: ${formats.number(imported.added)} added, ${formats.number(imported.skipped)} already on the list.` : "Companies: no list imported.",
    notSaved: (message: string) => `Your choices could not be saved: ${message}`,
    done: "Done",
  },
  settings: {
    title: "Settings",
    sources: "Sources",
    enabled: "On",
    source: "Source",
    freshness: "Freshness window (hours)",
    maxAge: "Maximum age (days)",
    maxPages: "Page limit",
    defaultValue: (value: number) => `default ${formats.number(value)}`,
    outOfRange: (name: string, min: number, max: number | undefined) =>
      `${name} must be a whole number ${max === undefined ? `of at least ${formats.number(min)}` : `from ${formats.number(min)} to ${formats.number(max)}`}.`,
    keys: "API keys",
    keysHint: "Keys stay in this browser. They are never part of an export or the cache.",
    keySet: "saved",
    keyNotSet: "not saved",
    keyDesktopOnly: "Only in the desktop app or CLI",
    keyInput: (label: string, source: string) => `${label} (${source})`,
    keySave: "Save key",
    keyRemove: "Remove key",
    noKeys: "No source needs a key.",
    reopenSetup: "Run the setup again",
    files: "Settings file",
    filesHint: "The file follows the CLI's presets.json: page limits and maximum ages per source. It never contains API keys.",
    export: "Export settings",
    import: "Import settings",
    imported: (sources: number, ignored: readonly string[]) =>
      `Settings of ${formats.counted(sources, { one: "source", other: "sources" })} imported.${ignored.length > 0 ? ` Ignored, the web app has no equivalent: ${ignored.join(", ")}.` : ""}`,
    importFailed: (message: string) => `The file could not be imported: ${message}`,
    fileUnreadable: "The file could not be read.",
    notSaved: (message: string) => `Your settings could not be saved: ${message}`,
    keysNotSaved: (message: string) => `Your keys could not be saved and are lost when you reload the page: ${message}`,
    close: "Close settings",
    language: "Language",
    languageAuto: "Same as the browser",
    colorScheme: "Colour scheme",
    colorSchemes: { light: "Light", dark: "Dark", paper: "Paper", system: "Same as the system" },
  },
};
