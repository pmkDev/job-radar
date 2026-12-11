import { AI_PRESET_IDS, type AiPresetId, type AiProviderId, type SetupEvent, type SetupState } from "@job-radar/core";
import { useState } from "preact/hooks";
import { AI_KEY_URLS } from "../ai-keys.js";
import type { Messages } from "../i18n/en.js";
import { AiPresetResult } from "./AiPresetResult.js";

type AiFlow = Extract<SetupState, { step: "ai" }>;

interface SetupAiStepProps {
  flow: AiFlow;
  messages: Messages;
  send: (event: SetupEvent) => void;
  /** The task settings differ from the defaults: a preset would overwrite the user's changes, so it asks first. */
  tasksChanged: boolean;
}

/**
 * The optional AI providers step of the assistant: tick the providers, one key card per provider that needs one
 * (the key is tested and kept for this visit only), then the preset with what it switched off and why.
 */
export function SetupAiStep({ flow, messages, send, tasksChanged }: SetupAiStepProps) {
  const text = messages.setup.assistant.ai;
  const names = messages.setup.dialog.ai.providers;
  const [asking, setAsking] = useState(false);

  if (flow.phase === "choose") {
    return (
      <div class="setup-ai" data-phase="choose">
        <h3>{text.title}</h3>
        <p>{text.intro}</p>
        {flow.problem !== undefined && (
          <p class="problem" role="alert">
            {flow.problem === "none-chosen" ? text.chooseOne : text.noKey}
          </p>
        )}
        <ul class="setup-sources">
          {flow.providers.map((provider) => (
            <li key={provider.id} data-provider={provider.id}>
              <label>
                <input type="checkbox" checked={provider.selected} onChange={() => send({ type: "toggle", id: provider.id })} /> {names[provider.id]}
              </label>
              <span class="muted"> {provider.alreadySet ? text.keySet : provider.needsKey ? text.needsKey : text.noKeyNeeded}</span>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => send({ type: "confirm-providers" })}>
          {text.next}
        </button>{" "}
        <button type="button" class="plain" onClick={() => send({ type: "skip-ai" })}>
          {text.skipStep}
        </button>
      </div>
    );
  }

  if (flow.phase === "preset") {
    const inUse = new Set<AiProviderId>(flow.outcomes.filter(({ key }) => key !== "skipped").map(({ id }) => id));
    return (
      <div class="setup-ai" data-phase="preset">
        <h3>{text.presetTitle}</h3>
        <p>{text.presetHint}</p>
        {flow.outcomes.some(({ id }) => id === "ollama") && <p class="muted">{text.ollama}</p>}
        <div role="group" aria-label={text.presetTitle} class="ai-presets">
          {AI_PRESET_IDS.map((preset: AiPresetId) => (
            <button type="button" key={preset} aria-pressed={flow.preset === preset} onClick={() => {
                setAsking(false);
                send({ type: "choose-preset", preset });
              }}>
              {messages.setup.dialog.aiTasks.presets[preset]}
            </button>
          ))}
        </div>
        {flow.result && <AiPresetResult messages={messages} result={flow.result} inUse={inUse} />}
        {asking && tasksChanged ? (
          <div class="ai-replace-ask" role="alert">
            <p class="notice">{text.replaceAsk}</p>
            <button type="button" onClick={() => send({ type: "confirm-preset" })}>
              {text.replaceTasks}
            </button>{" "}
            <button type="button" onClick={() => send({ type: "confirm-preset", keepTasks: true })}>
              {text.keepTasks}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => (tasksChanged ? setAsking(true) : send({ type: "confirm-preset" }))}>
            {text.apply}
          </button>
        )}
      </div>
    );
  }

  const { current } = flow;
  if (!current) return null;
  // Keyed by provider: the typed key lives in the form of the provider it was typed for and is gone with it.
  return <AiKeyForm key={current.id} flow={flow} current={current} messages={messages} send={send} />;
}

interface AiKeyFormProps {
  flow: AiFlow;
  current: NonNullable<AiFlow["current"]>;
  messages: Messages;
  send: (event: SetupEvent) => void;
}

/** The key card of one provider. Its draft is its own state, so a key typed here cannot show up for or be sent for another provider. */
function AiKeyForm({ flow, current, messages, send }: AiKeyFormProps) {
  const text = messages.setup.assistant.ai;
  const name = messages.setup.dialog.ai.providers[current.id];
  const [draft, setDraft] = useState("");
  const submit = (event: Event) => {
    event.preventDefault();
    const value = draft;
    setDraft("");
    send({ type: "key", value });
  };
  return (
    <form class="setup-key setup-ai" data-phase={flow.phase} onSubmit={submit}>
      <h3>{text.keyTitle(name)}</h3>
      <p>{text.keyHint}</p>
      <p>
        <a href={AI_KEY_URLS[current.id]} target="_blank" rel="noreferrer noopener">
          {messages.setup.assistant.howToGet}
        </a>
      </p>
      {current.alreadySet && <p class="muted">{text.alreadySet}</p>}
      {flow.phase === "testing" && <p role="status">{text.testing}</p>}
      {flow.phase === "failed" && (
        <p class="problem" role="alert">
          {text.testFailed(flow.message ?? "")}
        </p>
      )}
      {flow.phase === "key" && (
        <>
          <label>
            {text.keyLabel(name)}
            <input type="password" autocomplete="off" spellcheck={false} value={draft} onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)} />
          </label>
          <button type="submit">{text.test}</button>
          <button type="button" onClick={() => send({ type: "key", value: "" })}>
            {current.alreadySet ? text.skipKeep : text.skip}
          </button>
        </>
      )}
      {flow.phase === "failed" && (
        <>
          <button type="button" onClick={() => send({ type: "retry" })}>
            {text.retry}
          </button>
          <button type="button" onClick={() => send({ type: "keep" })}>
            {text.keepAnyway}
          </button>
          <button type="button" onClick={() => send({ type: "skip" })}>
            {current.alreadySet ? text.skipKeep : text.skip}
          </button>
        </>
      )}
    </form>
  );
}
