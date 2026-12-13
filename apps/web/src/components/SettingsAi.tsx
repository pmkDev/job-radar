import type { AiCapabilities } from "@job-radar/core";
import { useRef, useState } from "preact/hooks";
import { aiCapabilitiesOf, aiTestModelOf, AI_KEY_PROVIDERS, AI_KEY_URLS, hasEndpoint, isKeyOptional, type AiEndpointProvider, type AiKeyProvider, type AiKeyTestResult } from "../ai-keys.js";
import { DEFAULT_AI_ENDPOINTS } from "../ai-endpoints.js";
import { OLLAMA_ORIGIN_COMMANDS, OLLAMA_SYSTEMS, PAGES_ORIGIN } from "../ollama-setup.js";
import type { Messages } from "../i18n/en.js";
import { SettingRow } from "./SettingRow.js";
import type { useSetup } from "./use-setup.js";

const CAPABILITIES = ["structuredOutput", "pdfInput", "embeddings", "webSearch"] as const satisfies readonly (keyof AiCapabilities)[];

type TestState = { name: "idle" } | { name: "no-key" } | { name: "testing" } | { name: "done"; result: AiKeyTestResult };

type EndpointState = { name: "idle" } | { name: "saved" } | { name: "rejected"; message: string };

interface EndpointFieldProps {
  messages: Messages;
  provider: AiEndpointProvider;
  ai: ReturnType<typeof useSetup>["ai"];
  /** Called when the endpoint in use changed, so that a key test result for the old endpoint can be dropped. */
  onChanged: () => void;
}

/**
 * The endpoint of OpenAI or Ollama. In the local web app it can be changed and is checked before it is kept; on
 * the published page it is fixed, and the section says why.
 */
function EndpointField({ messages, provider, ai, onChanged }: EndpointFieldProps) {
  const text = messages.setup.dialog.ai;
  const name = text.providers[provider];
  const current = ai.endpoint(provider);
  const [draft, setDraft] = useState<string | undefined>();
  const [state, setState] = useState<EndpointState>({ name: "idle" });
  const apply = (value: string) => {
    const check = ai.setEndpoint(provider, value);
    if (check.ok) {
      if (check.endpoint !== current) onChanged();
      setDraft(undefined);
      setState({ name: "saved" });
    } else {
      setState({ name: "rejected", message: text.endpoint.problems[check.problem] });
    }
  };
  if (!ai.customEndpoints) {
    return (
      <div class="ai-endpoint" data-fixed="true">
        <h4>{text.endpoint.title}</h4>
        <p class="setting-hint">{text.endpoint.inUse(current)}</p>
        <p class="setting-hint ai-endpoint-notice">{text.endpoint.hostedNotice}</p>
      </div>
    );
  }
  const label = text.endpoint.label(name);
  return (
    <form
      class="ai-endpoint"
      data-fixed="false"
      onSubmit={(event) => {
        event.preventDefault();
        apply(draft ?? current);
      }}
    >
      <SettingRow title={text.endpoint.title} hint={text.endpoint.hint(DEFAULT_AI_ENDPOINTS[provider])} detail={<p class="setting-hint">{text.endpoint.localHint}</p>}>
        <input
          type="text"
          aria-label={label}
          autocomplete="off"
          spellcheck={false}
          value={draft ?? current}
          onInput={(event) => {
            setDraft((event.currentTarget as HTMLInputElement).value);
            setState({ name: "idle" });
          }}
        />
        <button type="submit">{text.endpoint.use}</button>
        {current !== DEFAULT_AI_ENDPOINTS[provider] && (
          <button type="button" class="plain" onClick={() => apply(DEFAULT_AI_ENDPOINTS[provider])}>
            {text.endpoint.useStandard}
          </button>
        )}
      </SettingRow>
      <p class="setting-hint ai-endpoint-status" role={state.name === "rejected" ? "alert" : "status"} aria-live="polite" data-state={state.name}>
        {state.name === "saved" && text.endpoint.saved}
        {state.name === "rejected" && state.message}
        {state.name === "idle" && text.endpoint.inUse(current)}
      </p>
    </form>
  );
}

/** How to allow this page in Ollama, per operating system, and what the browser asks. */
function OllamaHelp({ messages }: { messages: Messages }) {
  const text = messages.setup.dialog.ai.ollama;
  return (
    <div class="ai-ollama-help" role="note">
      <h4>{text.title}</h4>
      <p>{text.intro}</p>
      <p>{text.originSetting(PAGES_ORIGIN)}</p>
      <ul>
        {OLLAMA_SYSTEMS.map((system) => (
          <li key={system} data-system={system}>
            <strong>{text.systems[system].name}</strong>
            <pre>
              <code>{OLLAMA_ORIGIN_COMMANDS[system]}</code>
            </pre>
            <span class="setting-hint">{text.systems[system].note}</span>
          </li>
        ))}
      </ul>
      <p>{text.permission}</p>
      <p>{text.safari}</p>
      <p>{text.model(aiTestModelOf("ollama"))}</p>
    </div>
  );
}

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
  // Counts the keys each provider has had in this visit, so that the result of a test that outlives its key is dropped.
  const keyGeneration = useRef<Partial<Record<AiKeyProvider, number>>>({});
  const resetTest = (provider: AiKeyProvider) => {
    keyGeneration.current[provider] = (keyGeneration.current[provider] ?? 0) + 1;
    // A result belongs to the key and the endpoint it tested.
    setTests((current) => ({ ...current, [provider]: { name: "idle" } }));
  };
  const newKey = resetTest;

  return (
    <>
      <p class="setting-hint">{text.intro}</p>
      {AI_KEY_PROVIDERS.map((provider) => {
        const name = text.providers[provider];
        const fieldName = text.keyLabel(name);
        const draft = drafts[provider] ?? "";
        const set = ai.keysSet.has(provider);
        const keyOptional = isKeyOptional(provider);
        const test = tests[provider] ?? { name: "idle" };
        const use = () => {
          const value = draft.trim();
          if (value === "") return;
          setDrafts((current) => ({ ...current, [provider]: "" }));
          newKey(provider);
          ai.saveKey(provider, value);
        };
        const runTest = async () => {
          use();
          if (draft.trim() === "" && !set && !keyOptional) return setTests((current) => ({ ...current, [provider]: { name: "no-key" } }));
          setTests((current) => ({ ...current, [provider]: { name: "testing" } }));
          const generation = keyGeneration.current[provider];
          const result = await ai.test(provider);
          if (keyGeneration.current[provider] !== generation) return;
          setTests((current) => ({ ...current, [provider]: { name: "done", result } }));
        };
        const capabilities = aiCapabilitiesOf(provider);
        return (
          <div class="ai-provider" data-provider={provider} key={provider}>
            <div class="notice ai-risk" role="note">
              <strong>{text.riskTitle}</strong>
              <p>{text.riskNotice}</p>
              <p>{keyOptional ? text.ollamaKey : text.dedicatedKey(name)}</p>
            </div>
            {hasEndpoint(provider) && <EndpointField messages={messages} provider={provider} ai={ai} onChanged={() => resetTest(provider)} />}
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
                      {set ? text.keyStates.saved : keyOptional ? text.keyStates.optional : text.keyStates.missing}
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
                  <button
                    type="button"
                    class="plain"
                    aria-label={`${text.remove}: ${name}`}
                    onClick={() => {
                      newKey(provider);
                      ai.removeKey(provider);
                    }}
                  >
                    {text.remove}
                  </button>
                )}
                <a href={AI_KEY_URLS[provider]} target="_blank" rel="noopener noreferrer" aria-label={text.whereFor(name)}>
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
            {provider === "ollama" && <OllamaHelp messages={messages} />}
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
