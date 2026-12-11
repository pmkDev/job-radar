import type { AiCapabilities, KeyOutcome } from "@job-radar/core";
import { formatsFor } from "./formats.js";

const formats = formatsFor("en");

/** Why a provider lacks a capability, by provider; a capability that is not listed has no specific reason. */
export type CapabilityReasons = Record<"anthropic" | "gemini", Partial<Record<keyof AiCapabilities, string>>>;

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
    freshness: "Freshness window (hours)",
    maxAge: "Maximum age (days)",
    maxPages: "Page limit",
    defaultValue: (value: number) => `default ${formats.number(value)}`,
    outOfRange: (name: string, min: number, max: number | undefined) =>
      `${name} must be a whole number ${max === undefined ? `of at least ${formats.number(min)}` : `from ${formats.number(min)} to ${formats.number(max)}`}.`,
    keys: "API keys",
    keysHint: "Keys stay in this browser. They are never part of an export or the cache.",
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
  },
  /** The settings dialog: its sections and the rows in them. */
  dialog: {
    searchLabel: "Search settings",
    searchPlaceholder: "Search settings",
    /** The accessible name of the list of sections. */
    sectionsLabel: "Settings sections",
    noMatch: "No settings match.",
    sections: { appearance: "Appearance", sources: "Sources", keys: "API keys", ai: "AI providers", companies: "Companies", data: "Data & setup" },
    /** Words the search also finds a section by, besides its name and the names inside it. */
    keywords: {
      appearance: "colour color theme scheme light dark paper system language",
      sources: "job boards job sites switch on off freshness reload maximum age page limit",
      keys: "keys token password credentials",
      ai: "ai providers anthropic claude gemini google key api model llm capabilities structured output pdf embeddings web search risk remember",
      companies: "company companies list find add remove import export",
      data: "data setup assistant settings file export import",
    },
    ai: {
      intro: "AI providers do the work that needs a language model. You pay your provider directly; job-radar has no server and sees nothing.",
      providers: { anthropic: "Anthropic", gemini: "Gemini" },
      keyLabel: (provider: string) => `${provider} API key`,
      keyHint: "The key stays in memory for this visit. A reload forgets it, unless you choose to remember it.",
      keyStates: { saved: "key in use", missing: "no key" },
      save: "Use key",
      remove: "Remove key",
      test: "Test key",
      testing: "Testing the key ...",
      testHint: "Sends one request of a few tokens to the provider.",
      noTest: "The key cannot be tested here.",
      testWorking: "The key works.",
      testFailed: {
        rejected: "The provider did not accept the key, or the account has no credit.",
        "rate-limited": "The provider's rate limit is reached. Try again later.",
        network: "The provider could not be reached. Check your connection.",
        other: "The test failed.",
      },
      noKeyToTest: "Enter a key first.",
      remember: "Remember the key in this browser",
      rememberHint: "Off by default. When on, the key is stored in plain text in this browser's local storage until you turn this off or remove the key.",
      where: "Where to get it?",
      whereFor: (provider: string) => `Where to get it?: ${provider}`,
      riskTitle: "A key in a browser carries a risk",
      riskNotice:
        "Any script that runs on this page, and anyone who uses this browser profile, can read a key that is stored here. job-radar never exports it, caches it or writes it to a message, but it cannot protect it from the browser itself.",
      dedicatedKey: (provider: string) =>
        `Use a dedicated ${provider} key with a spending limit, for example from a workspace with a limit, so that a leaked key costs little. Do not reuse a key you use elsewhere.`,
      capabilitiesTitle: "What the provider can do",
      capabilityNames: { structuredOutput: "Structured output", pdfInput: "PDF input", embeddings: "Embeddings", webSearch: "Web search" },
      capabilityAvailable: "available",
      capabilityUnavailable: "not available",
      /** Why a provider lacks an option, by provider and capability. */
      reasons: {
        anthropic: { embeddings: "Anthropic offers no embeddings. Matching uses a model that runs in your browser instead." },
        gemini: {},
      } as CapabilityReasons,
      noReason: "The provider does not offer it.",
    },
    colorScheme: "Colour scheme",
    colorSchemeHint: "Light, dark, a warm paper look, or the same as your system.",
    colorSchemes: { light: "Light", dark: "Dark", paper: "Paper", system: "System" },
    languageHint: "The language of the app.",
    boardsTitle: "Job boards",
    boardsHint: "They ask the job boards of the companies on your list.",
    sitesTitle: "Job sites",
    sitesHint: "They search whole markets, not only your companies.",
    badgeDesktopOnly: "desktop only",
    badgeKeyNeeded: "key needed",
    /** The limits a source runs with, in one line: "reloads after 6 h · max 30 days · 10 pages". Parts without a value are left out. */
    limits: (limits: { reloadHours: number; maxAgeDays: number | undefined; maxPages: number | undefined }) =>
      [
        `reloads after ${formats.number(limits.reloadHours)} h`,
        limits.maxAgeDays === undefined ? undefined : `max ${formats.counted(limits.maxAgeDays, { one: "day", other: "days" })}`,
        limits.maxPages === undefined ? undefined : formats.counted(limits.maxPages, { one: "page", other: "pages" }),
      ]
        .filter((part) => part !== undefined)
        .join(" · "),
    adjust: "Adjust",
    adjustSource: (source: string) => `Adjust: ${source}`,
    keyStates: { saved: "saved", required: "required", optional: "optional" },
    keyWhere: "Where to get it?",
    keyWhereFor: (label: string, source: string) => `Where to get it?: ${label} (${source})`,
    settingsFileTitle: "Settings file",
    setupTitle: "Setup assistant",
    setupHint: "Choose sources and keys again, step by step. This closes the settings.",
  },
};
