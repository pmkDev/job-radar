import type { AiCapabilities, AiEndpointProblem, KeyOutcome } from "@job-radar/core";
import { formatsFor } from "./formats.js";

const formats = formatsFor("en");

/** Why a provider lacks a capability, by provider; a capability that is not listed has no specific reason. */
export type CapabilityReasons = Record<"anthropic" | "gemini" | "openai" | "ollama", Partial<Record<keyof AiCapabilities, string>>>;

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
    sections: { appearance: "Appearance", sources: "Sources", keys: "API keys", ai: "AI providers", aiTasks: "AI tasks", companies: "Companies", data: "Data & setup" },
    /** Words the search also finds a section by, besides its name and the names inside it. */
    keywords: {
      appearance: "colour color theme scheme light dark paper system language",
      sources: "job boards job sites switch on off freshness reload maximum age page limit",
      keys: "keys token password credentials",
      ai: "ai providers anthropic claude gemini google openai ollama gpt local endpoint origin key api model llm capabilities structured output pdf embeddings web search risk remember",
      aiTasks: "ai tasks switch on off provider model cost limit budget judge explanation reranking research embeddings extraction classification family bias pinned",
      companies: "company companies list find add remove import export",
      data: "data setup assistant settings file export import",
    },
    ai: {
      intro: "AI providers do the work that needs a language model. You pay your provider directly; job-radar has no server and sees nothing.",
      providers: { anthropic: "Anthropic", gemini: "Gemini", openai: "OpenAI", ollama: "Ollama" },
      keyLabel: (provider: string) => `${provider} API key`,
      keyHint: "The key stays in memory for this visit. A reload forgets it, unless you choose to remember it.",
      keyStates: { saved: "key in use", missing: "no key", optional: "no key (optional)" },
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
        "ollama-unreachable":
          "Ollama could not be reached, or it did not allow this page. Check that Ollama is running, that this page's origin is allowed (see the setup help below) and that Ollama was restarted afterwards, and that you allowed local network access when the browser asked.",
        other: "The test failed.",
      },
      noKeyToTest: "Enter a key first.",
      /** Ollama needs no key; a proxy in front of it may. */
      ollamaKey: "Ollama itself needs no key, and a local Ollama is not reachable from outside your machine. Enter a key only if a proxy in front of it asks for one; it is then kept like every other key.",
      endpoint: {
        title: "Endpoint",
        label: (provider: string) => `${provider} endpoint`,
        hint: (standard: string) => `The address the requests go to. Standard: ${standard}`,
        use: "Use endpoint",
        useStandard: "Use the standard endpoint",
        inUse: (endpoint: string) => `In use: ${endpoint}`,
        saved: "The endpoint is saved.",
        localHint: "In the local web app you can use another OpenAI-compatible endpoint, for example a server on this machine or in your network. Your key is sent to this endpoint, so use only an address you trust. Use https:// unless it runs on this machine.",
        hostedNotice:
          "On the published page the endpoint is fixed. Its security policy lets the page connect only to the fixed providers and to localhost:11434 (Ollama), and a policy that is set when the page is built cannot admit an address chosen later. A freely chosen endpoint works only in the local web app.",
        problems: {
          empty: "Enter an address.",
          "not-a-url": "This is not a valid address. Example: http://localhost:11434",
          scheme: "The address must start with http:// or https://.",
          insecure: "An endpoint that is not on this machine must use https://, so that your key and prompts are not sent unencrypted.",
          credentials: "Leave the user name and password out of the address. Use the key field instead.",
          query: "Leave the query and the fragment out of the address.",
          "not-fixed": "Only the standard endpoint works on the published page. Another endpoint works only in the local web app.",
        } satisfies Record<AiEndpointProblem, string>,
      },
      ollama: {
        title: "Use Ollama from this page",
        intro: "Ollama runs on your own computer. This page can talk to it once Ollama allows the page's origin and your browser lets the page reach your local network.",
        originSetting: (origin: string) =>
          `Allow the origin ${origin} in Ollama's setting OLLAMA_ORIGINS and restart Ollama completely. In the local web app, allow its own address instead, for example http://localhost:5173. Without it Ollama answers 403, which the browser shows as a failed connection (a CORS error).`,
        systems: {
          macos: { name: "macOS", note: "Run this in Terminal, then quit Ollama from the menu bar and start it again." },
          linux: { name: "Linux (systemd)", note: "Run this in a terminal; the service restarts with the new setting." },
          windows: {
            name: "Windows",
            note: "Run this in a terminal. setx only affects programs started afterwards, so end the running Ollama process (the one on port 11434, for example in Task Manager); the tray app starts it again.",
          },
        },
        permission: "Chrome and Firefox ask once for permission to access devices on your local network when this page first calls Ollama. Allow it. If you refused, allow it in the site settings of this page.",
        safari: "Safari is not supported for Ollama.",
        model: (model: string) => `The model must be installed on your computer: ollama pull ${model}`,
      },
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
        openai: {
          pdfInput: "job-radar sends only text to an OpenAI-compatible endpoint. Paste the CV as text.",
          webSearch: "The API OpenAI and Ollama share has no web search. Employer research needs Anthropic or Gemini.",
        },
        ollama: {
          pdfInput: "job-radar sends only text to an OpenAI-compatible endpoint. Paste the CV as text.",
          webSearch: "Ollama has no web search. Employer research stays off when Ollama is the only provider.",
        },
      } as CapabilityReasons,
      noReason: "The provider does not offer it.",
    },
    aiTasks: {
      intro: "Every task that uses an AI model, with the provider and model it runs on and what one operation may cost. Changes are kept in this browser.",
      tasks: {
        "cv-extraction": "CV extraction",
        embedding: "Embeddings",
        reranking: "Reranking",
        explanation: "Explanation",
        judge: "Judge",
        research: "Employer research",
        "mail-classification": "Mail classification",
        "cv-generation": "CV generation",
      },
      providers: { anthropic: "Anthropic", gemini: "Gemini", ollama: "Ollama", browser: "In this browser" },
      on: "On",
      off: "Off",
      switchLabel: (task: string) => `${task}: on`,
      providerLabel: (task: string) => `${task}: provider`,
      modelLabel: (task: string) => `${task}: model`,
      limitLabel: (task: string) => `${task}: cost limit (USD)`,
      limitHint: "The estimated cost of one operation above which job-radar asks first. Enter 0 to always ask.",
      modelHint: "A fixed model version, never a moving name such as latest.",
      /** Why a provider cannot be chosen; shown next to its name. */
      notSetUp: (provider: string) => `${provider} is not set up. Add its key under "AI providers".`,
      notSetUpOllama: 'Ollama is not set up. Add a key, choose an endpoint, or run the key test under "AI providers".',
      lacks: (provider: string, capability: string) => `${provider} has no ${capability.toLowerCase()}, which this task needs`,
      unavailable: (provider: string, reason: string) => `${provider} (not available: ${reason})`,
      currentProblem: (reason: string) => `This task cannot run as set: ${reason}`,
      invalidLimit: "The cost limit must be a number of 0 or more.",
      invalidModel: { empty: "Enter a model id.", latest: "Use a fixed model version, not \"latest\".", tag: "An Ollama model needs a tag, for example qwen3:14b." },
      familyWarning: (judge: string, explanation: string, family: string) =>
        `The judge (${judge}) and the explanation (${explanation}) use the same model family (${family}). The judge may favour answers of its own family; choose a judge from another one.`,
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
