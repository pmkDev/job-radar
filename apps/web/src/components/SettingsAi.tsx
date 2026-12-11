import type { AiCapabilities } from "@job-radar/core";
import { useState } from "preact/hooks";
import { aiCapabilitiesOf, AI_KEY_PROVIDERS, type AiKeyProvider, type AiKeyTestResult } from "../ai-keys.js";
import type { Messages } from "../i18n/en.js";
import { SettingRow } from "./SettingRow.js";
import type { useSetup } from "./use-setup.js";

const CAPABILITIES = ["structuredOutput", "pdfInput", "embeddings", "webSearch"] as const satisfies readonly (keyof AiCapabilities)[];

const KEY_URLS: Record<AiKeyProvider, string> = {
  anthropic: "https://console.anthropic.com/settings/keys",
  gemini: "https://aistudio.google.com/app/apikey",
};

type TestState = { name: "idle" } | { name: "no-key" } | { name: "testing" } | { name: "done"; result: AiKeyTestResult };

interface SettingsAiProps {
  messages: Messages;
  ai: ReturnType<typeof useSetup>["ai"];
}

/**
 * The AI providers: the risk of a key in a browser, then per provider a password field (the key stays in memory
 * unless "remember" is on), a test with one cheap request, and what the provider can do with the reason for
 * what it cannot. A key is never shown, not even as a result or an error.
 */
export function SettingsAi({ messages, ai }: SettingsAiProps) {
  const text = messages.setup.dialog.ai;
  const [drafts, setDrafts] = useState<Partial<Record<AiKeyProvider, string>>>({});
  const [tests, setTests] = useState<Partial<Record<AiKeyProvider, TestState>>>({});

  return (
    <>
      <p class="setting-hint">{text.intro}</p>
      {AI_KEY_PROVIDERS.map((provider) => {
        const name = text.providers[provider];
        const fieldName = text.keyLabel(name);
        const draft = drafts[provider] ?? "";
        const set = ai.keysSet.has(provider);
        const test = tests[provider] ?? { name: "idle" };
        const use = () => {
          const value = draft.trim();
          if (value === "") return;
          setDrafts((current) => ({ ...current, [provider]: "" }));
          ai.saveKey(provider, value);
        };
        const runTest = async () => {
          use();
          if (draft.trim() === "" && !set) return setTests((current) => ({ ...current, [provider]: { name: "no-key" } }));
          setTests((current) => ({ ...current, [provider]: { name: "testing" } }));
          const result = await ai.test(provider);
          setTests((current) => ({ ...current, [provider]: { name: "done", result } }));
        };
        const capabilities = aiCapabilitiesOf(provider);
        return (
          <div class="ai-provider" data-provider={provider} key={provider}>
            <div class="notice ai-risk" role="note">
              <strong>{text.riskTitle}</strong>
              <p>{text.riskNotice}</p>
              <p>{text.dedicatedKey(name)}</p>
            </div>
            <form
              class="key-row"
              onSubmit={(event) => {
                event.preventDefault();
                use();
              }}
            >
              <SettingRow
                title={fieldName}
                hint={text.keyHint}
                detail={
                  <p class="setting-hint">
                    <span class="tag" data-state={set ? "saved" : "optional"}>
                      {set ? text.keyStates.saved : text.keyStates.missing}
                    </span>
                  </p>
                }
              >
                <input
                  type="password"
                  aria-label={fieldName}
                  autocomplete="off"
                  spellcheck={false}
                  value={draft}
                  onInput={(event) => setDrafts((current) => ({ ...current, [provider]: (event.currentTarget as HTMLInputElement).value }))}
                />
                <button type="submit">{text.save}</button>
                {ai.canTest && (
                  <button type="button" onClick={() => void runTest()} disabled={test.name === "testing"}>
                    {text.test}
                  </button>
                )}
                {set && (
                  <button type="button" class="plain" aria-label={`${text.remove}: ${name}`} onClick={() => ai.removeKey(provider)}>
                    {text.remove}
                  </button>
                )}
                <a href={KEY_URLS[provider]} target="_blank" rel="noopener noreferrer" aria-label={text.whereFor(name)}>
                  {text.where}
                </a>
              </SettingRow>
            </form>
            <p class="setting-hint ai-test" role="status" aria-live="polite" data-state={test.name === "done" ? test.result.result : test.name}>
              {test.name === "testing" && text.testing}
              {test.name === "done" && (test.result.result === "working" ? text.testWorking : text.testFailed[test.result.reason])}
              {test.name === "no-key" && text.noKeyToTest}
              {test.name === "idle" && (ai.canTest ? text.testHint : text.noTest)}
            </p>
            <SettingRow title={text.remember} hint={text.rememberHint}>
              <input
                type="checkbox"
                aria-label={text.remember}
                checked={ai.remembered.has(provider)}
                onChange={(event) => ai.remember(provider, (event.currentTarget as HTMLInputElement).checked)}
              />
            </SettingRow>
            <h4>{text.capabilitiesTitle}</h4>
            <ul class="ai-capabilities">
              {CAPABILITIES.map((capability) => {
                const available = capabilities[capability];
                return (
                  <li key={capability} data-capability={capability} data-available={available ? "true" : "false"}>
                    <strong>{text.capabilityNames[capability]}</strong>: {available ? text.capabilityAvailable : text.capabilityUnavailable}
                    {!available && <span class="setting-hint"> {text.reasons[provider][capability] ?? text.noReason}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </>
  );
}
