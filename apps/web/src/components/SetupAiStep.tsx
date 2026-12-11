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
}

/**
 * The optional AI providers step of the assistant: tick the providers, one key card per provider that needs one
 * (the key is tested and kept for this visit only), then the preset with what it switched off and why.
 */
export function SetupAiStep({ flow, messages, send }: SetupAiStepProps) {
  const text = messages.setup.assistant.ai;
  const names = messages.setup.dialog.ai.providers;
  const [draft, setDraft] = useState("");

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
            <button type="button" key={preset} aria-pressed={flow.preset === preset} onClick={() => send({ type: "choose-preset", preset })}>
              {messages.setup.dialog.aiTasks.presets[preset]}
            </button>
          ))}
        </div>
        {flow.result && <AiPresetResult messages={messages} result={flow.result} inUse={inUse} />}
        <button type="button" onClick={() => send({ type: "confirm-preset" })}>
          {text.apply}
        </button>{" "}
        <button type="button" class="plain" onClick={() => send({ type: "skip-ai" })}>
          {text.skipStep}
        </button>
      </div>
    );
  }

  const { current } = flow;
  if (!current) return null;
  const name = names[current.id];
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
