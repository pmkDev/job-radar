import { AI_PROVIDERS, AI_TASK_IDS, applyAiPreset, checkAiEndpoint, type AiCallContext, type AiEndpointCheck, type AiTaskId, type AiTaskSetting, type AiTaskSettings, type AiPresetId, type AiPresetResult, type AiSetupProviderSpec, type SourcePlugin } from "@job-radar/core";
import { useMemo, useRef, useState } from "preact/hooks";
import { aiCapabilitiesOf, AI_KEY_PROVIDERS, hasEndpoint, isKeyOptional, splitStoredKeys, storedKeysOf, withRemembered, type AiEndpointProvider, type AiKeys, type AiKeyProvider, type AiKeyTester, type AiKeyTestResult, type AiProviderFactory } from "../ai-keys.js";
import { DEFAULT_AI_ENDPOINTS, endpointOf, loadAiEndpoints, saveAiEndpoints, type AiEndpoints } from "../ai-endpoints.js";
import { loadOllamaSetUp, saveOllamaSetUp } from "../ollama-set-up-flag.js";
import { aiAvailability, aiTasksChanged, configuredAiProviders, loadAiTaskSettings, saveAiTaskSettings } from "../ai-task-settings.js";
import { loadKeys, saveKeys } from "../key-store.js";
import type { Messages } from "../i18n/en.js";
import { isEnabled, loadRadarSettings, runSettingsOf, saveRadarSettings, type RadarSettings, type RunSettings } from "../radar-settings.js";
import type { Reach } from "../radar.js";
import type { AssistantResult } from "../setup-assistant.js";
import { exportSettings, importSettings } from "../settings-file.js";
import type { KeyValueStore } from "../view-settings.js";

export type SetupView = "closed" | "assistant";

interface UseSetupOptions {
  /** The sources the app knows; without them there is no setup and no settings. */
  plugins: readonly SourcePlugin[] | undefined;
  /** Browser storage for the settings and the keys. The assistant opens on its own only where settings can be kept. */
  storage: KeyValueStore | undefined;
  messages: Messages;
  /** The ids of the roles chosen in the filters. */
  roles: readonly string[];
  saveFile?: ((name: string, text: string) => void) | undefined;
  /** Which sources the app's transport can call. */
  reach: Reach;
  /** Sends the test request of an AI key; without it an AI key cannot be tested. */
  testAiKey?: AiKeyTester | undefined;
  /** Whether an AI endpoint other than the fixed ones may be chosen: only in the local web app, not on the published page. */
  customEndpoints?: boolean | undefined;
  /** The AI endpoints a self-hosted build admits besides the fixed ones. */
  allowedEndpoints?: readonly string[] | undefined;
  /** Builds the adapter of a provider for real work, from the key kept in this hook; without it no AI task can run. */
  createAiProvider?: AiProviderFactory | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The settings, the keys and whether the setup assistant is open, with the run settings the radar loads with.
 * The keys stay in this hook and the browser storage; the settings dialog gets the names of the keys that are
 * set, never their values.
 */
const NO_ENDPOINTS: readonly string[] = [];

export function useSetup({ plugins, storage, messages, roles, saveFile, reach, testAiKey, customEndpoints = false, allowedEndpoints = NO_ENDPOINTS, createAiProvider }: UseSetupOptions) {
  const text = messages.setup;
  const [settings, setSettings] = useState<RadarSettings>(() => loadRadarSettings(storage));
  // The AI keys live apart from the source keys: they are in memory for the visit and reach the storage only when remembered.
  const [{ sourceKeys: initialKeys, ai: initialAi }] = useState(() => splitStoredKeys(loadKeys(storage)));
  const [keys, setKeys] = useState<Record<string, string>>(initialKeys);
  const [aiKeys, setAiKeys] = useState<AiKeys>(initialAi);
  const [endpoints, setEndpoints] = useState<AiEndpoints>(() => loadAiEndpoints(storage, customEndpoints, allowedEndpoints));
  const [aiTasks, setAiTasks] = useState<AiTaskSettings>(() => loadAiTaskSettings(storage));
  // Providers whose key test worked in this visit: for Ollama, which needs no key, the proof that it is set up.
  // The set-up of Ollama is kept in the browser (a flag, no key), so a reload does not undo it.
  const [verified, setVerified] = useState<ReadonlySet<AiKeyProvider>>(() => (loadOllamaSetUp(storage) ? new Set<AiKeyProvider>(["ollama"]) : new Set()));
  const markVerified = (provider: AiKeyProvider) => {
    if (provider === "ollama") saveOllamaSetUp(storage, true);
    setVerified((current) => new Set(current).add(provider));
  };
  const latest = useRef({ settings, keys, aiKeys, endpoints, aiTasks });
  const [view, setView] = useState<SetupView>(() => (plugins && storage && !settings.setupDone ? "assistant" : "closed"));
  // `origin` says which action the notice is about, so that a later success clears only its own problem.
  const [notice, setNotice] = useState<{ kind: "info" | "problem"; text: (texts: Messages["setup"]) => string; origin: "settings" | "keys" | "file" } | undefined>();
  // A notice keeps how to word itself, not the words: after a language switch it is worded in the new language.
  const clearNotice = (origin: "settings" | "keys") => setNotice((current) => (current?.origin === origin ? undefined : current));

  const changeSettings = (change: (current: RadarSettings) => RadarSettings) => {
    const next = change(latest.current.settings);
    latest.current = { ...latest.current, settings: next };
    setSettings(next);
    if (saveRadarSettings(storage, next)) clearNotice("settings");
    else setNotice({ kind: "problem", text: (t) => t.settings.notSaved(t.settings.storageUnavailable), origin: "settings" });
  };
  const changeKeys = (change: (current: Record<string, string>) => Record<string, string>) => {
    const next = change(latest.current.keys);
    latest.current = { ...latest.current, keys: next };
    setKeys(next);
    persistKeys();
  };
  const changeAiKeys = (change: (current: AiKeys) => AiKeys) => {
    const before = storedKeysOf(latest.current.keys, latest.current.aiKeys);
    const next = change(latest.current.aiKeys);
    latest.current = { ...latest.current, aiKeys: next };
    setAiKeys(next);
    // A key that is not remembered is not written, so that turning "remember" off removes the stored one; and
    // when the entry would not change (a key for this visit only), it is not touched, so that it cannot fail either.
    if (JSON.stringify(storedKeysOf(latest.current.keys, next)) !== JSON.stringify(before)) persistKeys();
  };
  /** Checks an endpoint and, when it is usable, keeps it (only a custom one is stored) and returns the check. */
  const changeEndpoint = (provider: AiEndpointProvider, value: string): AiEndpointCheck => {
    const check = checkAiEndpoint(value, { custom: customEndpoints, allowed: allowedEndpoints });
    if (!check.ok) return check;
    const { [provider]: _previous, ...others } = latest.current.endpoints;
    const next: AiEndpoints = check.endpoint === DEFAULT_AI_ENDPOINTS[provider] ? others : { ...others, [provider]: check.endpoint };
    latest.current = { ...latest.current, endpoints: next };
    setEndpoints(next);
    saveAiEndpoints(storage, next);
    return check;
  };
  /** Replaces the settings of all tasks and keeps the result in the browser. */
  const replaceAiTasks = (next: AiTaskSettings) => {
    latest.current = { ...latest.current, aiTasks: next };
    setAiTasks(next);
    if (saveAiTaskSettings(storage, next)) clearNotice("settings");
    else setNotice({ kind: "problem", text: (t) => t.settings.notSaved(t.settings.storageUnavailable), origin: "settings" });
  };
  /** Changes some fields of one task and keeps the result in the browser. */
  const changeAiTask = (task: AiTaskId, change: Partial<AiTaskSetting>) =>
    replaceAiTasks({ ...latest.current.aiTasks, [task]: { ...latest.current.aiTasks[task], ...change } });
  const persistKeys = () => {
    try {
      saveKeys(storage, storedKeysOf(latest.current.keys, latest.current.aiKeys));
      clearNotice("keys");
    } catch (error) {
      // The keys stay in memory for this visit; the notice tells that a reload loses them.
      setNotice({ kind: "problem", text: (t) => t.settings.keysNotSaved(messageOf(error)), origin: "keys" });
    }
  };

  /** The key of this visit for a provider, or the empty key of one that needs none; undefined when it has none. */
  const keyOfProvider = (provider: AiKeyProvider): string | undefined => latest.current.aiKeys.keys[provider] ?? (isKeyOptional(provider) ? "" : undefined);

  const rolesKey = roles.join(",");
  const run: RunSettings | undefined = useMemo(
    () => (plugins ? runSettingsOf(plugins, settings, keys, rolesKey === "" ? [] : rolesKey.split(","), reach) : undefined),
    [plugins, settings, keys, rolesKey, reach],
  );
  const keysSet = useMemo(() => new Set(Object.keys(keys)), [keys]);
  const aiKeysSet = useMemo(() => new Set(AI_KEY_PROVIDERS.filter((provider) => aiKeys.keys[provider] !== undefined)), [aiKeys]);

  // Ollama needs no key, so a key, a chosen endpoint or a key test that worked says that the user uses it.
  const aiSetUp = useMemo(() => {
    const setUp = new Set<AiKeyProvider>([...aiKeysSet, ...verified]);
    if (endpoints.ollama !== undefined) setUp.add("ollama");
    return configuredAiProviders(setUp);
  }, [aiKeysSet, verified, endpoints]);

  /** What the assistant's AI providers step offers: the providers that can be set up here, and which of them already are. Only where keys can be tested. */
  const aiProviders: readonly AiSetupProviderSpec[] | undefined = useMemo(
    () =>
      testAiKey
        ? (["anthropic", "gemini", "ollama"] as const).map((id) => ({
            id,
            label: AI_PROVIDERS[id].label,
            capabilities: aiCapabilitiesOf(id),
            needsKey: !isKeyOptional(id),
            alreadySet: aiSetUp.has(id),
          }))
        : undefined,
    [testAiKey, aiSetUp],
  );

  return {
    run,
    view,
    aiProviders,
    testAiKey,
    settings,
    keys,
    keysSet,
    /** What the AI keys section shows: which providers have a key and which are remembered, never the keys. */
    ai: {
      keysSet: aiKeysSet,
      remembered: aiKeys.remembered,
      canTest: testAiKey !== undefined,
      /** Whether an endpoint other than OpenAI's own or `localhost:11434` may be chosen. */
      customEndpoints: customEndpoints || allowedEndpoints.length > 0,
      /** The endpoint OpenAI or Ollama is used at. */
      endpoint: (provider: AiEndpointProvider) => endpointOf(endpoints, provider),
      /** Checks and keeps the endpoint of OpenAI or Ollama; a rejected one is not kept and the check says why. */
      setEndpoint: changeEndpoint,
      /** Keeps the key for this visit, and in the browser too when the provider is remembered. */
      saveKey: (provider: AiKeyProvider, value: string) => changeAiKeys((current) => ({ ...current, keys: { ...current.keys, [provider]: value } })),
      /** Removes the key from memory and from the browser, and with it the wish to remember. */
      removeKey: (provider: AiKeyProvider) => {
        if (provider === "ollama") saveOllamaSetUp(storage, false);
        const stillVerified = new Set([...verified].filter((id) => id !== provider));
        setVerified(stillVerified);
        const { [provider]: _removed, ...others } = latest.current.aiKeys.keys;
        changeAiKeys((current) => ({ keys: others, remembered: withRemembered(current.remembered, provider, false) }));
        // A task whose provider is no longer set up is switched off, so that nothing runs on a key that is gone; the row names the reason.
        const setUp = new Set<AiKeyProvider>([...Object.keys(others).filter((id): id is AiKeyProvider => AI_KEY_PROVIDERS.includes(id as AiKeyProvider)), ...stillVerified]);
        if (latest.current.endpoints.ollama !== undefined) setUp.add("ollama");
        const configured = configuredAiProviders(setUp);
        const current = latest.current.aiTasks;
        const orphaned = AI_TASK_IDS.filter((task) => current[task].enabled && !configured.has(current[task].provider));
        if (orphaned.length > 0) replaceAiTasks(Object.fromEntries(AI_TASK_IDS.map((task) => [task, orphaned.includes(task) ? { ...current[task], enabled: false } : current[task]])) as AiTaskSettings);
      },
      /** Turning it off removes the stored key and keeps the one in memory. */
      remember: (provider: AiKeyProvider, on: boolean) =>
        changeAiKeys((current) => ({ ...current, remembered: withRemembered(current.remembered, provider, on) })),
      /** Tests the key of the provider, from this hook's memory. */
      test: async (provider: AiKeyProvider): Promise<AiKeyTestResult> => {
        const key = latest.current.aiKeys.keys[provider] ?? (isKeyOptional(provider) ? "" : undefined);
        if (key === undefined || !testAiKey) return { result: "failed", reason: "other" };
        const result = hasEndpoint(provider) ? await testAiKey(provider, key, endpointOf(latest.current.endpoints, provider)) : await testAiKey(provider, key);
        // A key removed while the test ran no longer counts.
        const still = (latest.current.aiKeys.keys[provider] ?? "") === key;
        if (result.result === "working" && still) markVerified(provider);
        return result;
      },
    },
    /** The AI tasks page: the settings of every task, which providers can be chosen, and how to change a task. */
    aiTasks: {
      settings: aiTasks,
      /** The settings differ from the defaults: the user changed something a preset would overwrite. */
      changed: aiTasksChanged(aiTasks),
      configured: aiSetUp,
      change: changeAiTask,
      /** Gives every task the provider and model of a preset, using the providers that are set up, and returns what it switched off and why. */
      applyPreset: (preset: AiPresetId): AiPresetResult => {
        const result = applyAiPreset(preset, aiAvailability(aiSetUp));
        replaceAiTasks(result.settings);
        return result;
      },
      /** The provider adapter with the key of this visit, for a task to call; the key itself never leaves this hook. */
      /** Whether `providerFor` can build the provider: it has a key in memory (an Ollama may have none) and the app can build adapters. */
      canCall: (provider: AiKeyProvider) => createAiProvider !== undefined && keyOfProvider(provider) !== undefined,
      providerFor: (provider: AiKeyProvider, context: AiCallContext) => {
        const key = keyOfProvider(provider);
        if (key === undefined || !createAiProvider) return undefined;
        return createAiProvider(provider, key, hasEndpoint(provider) ? endpointOf(latest.current.endpoints, provider) : undefined, context);
      },
    },
    notice: notice && { kind: notice.kind, text: notice.text(text) },
    chosen: new Set((plugins ?? []).filter((plugin) => isEnabled(settings, plugin)).map(({ id }) => id)),
    reopenSetup: () => setView("assistant"),
    /** Puts the assistant aside without marking it done: it opens again on the next start. */
    close: () => setView("closed"),
    /** Closes the assistant without changes; it does not open on its own again. */
    cancelSetup: () => {
      changeSettings((current) => ({ ...current, setupDone: true }));
      setView("closed");
    },
    finishSetup: ({ selected, entered, ai }: AssistantResult) => {
      changeSettings((current) => ({ ...current, sources: [...selected], setupDone: true }));
      if (Object.keys(entered).length > 0) changeKeys((current) => ({ ...current, ...entered }));
      if (ai) {
        // The keys follow the session-only default: they enter memory, and reach the browser only for a provider that is remembered.
        const entries = Object.entries(ai.keys) as [AiKeyProvider, string][];
        if (entries.length > 0) changeAiKeys((current) => ({ ...current, keys: { ...current.keys, ...Object.fromEntries(entries) } }));
        // A provider without a key (Ollama) counts as set up for this visit once the user chose it.
        const keyless = ai.providers.filter(({ key }) => key === "none-needed").map(({ id }) => id);
        for (const provider of keyless) markVerified(provider);
        // A preset the user declined to apply (their own task settings were kept) leaves the settings alone.
        if (!ai.keepTasks) replaceAiTasks(ai.result.settings);
      }
      setView("closed");
    },
    changeSettings,
    saveKey: (envVar: string, value: string) => changeKeys((current) => ({ ...current, [envVar]: value })),
    removeKey: (envVar: string) =>
      changeKeys((current) => {
        const { [envVar]: _removed, ...others } = current;
        return others;
      }),
    exportFile: () => saveFile?.("presets.json", exportSettings(latest.current.settings)),
    importFile: (content: string) => {
      try {
        const { settings: next, sources, ignored } = importSettings(latest.current.settings, plugins ?? [], content);
        changeSettings(() => next);
        setNotice((current) => (current?.kind === "problem" ? current : { kind: "info", text: (t) => t.settings.imported(sources, ignored), origin: "file" }));
      } catch (error) {
        setNotice({ kind: "problem", text: (t) => t.settings.importFailed(messageOf(error)), origin: "file" });
      }
    },
    importUnreadable: () => setNotice({ kind: "problem", text: (t) => t.settings.importFailed(t.settings.fileUnreadable), origin: "file" }),
  };
}
