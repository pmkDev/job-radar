import type { SourcePlugin } from "@job-radar/core";
import { useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { reaches, type Reach } from "../radar.js";
import { SettingRow } from "./SettingRow.js";

interface SettingsKeysProps {
  plugins: readonly SourcePlugin[];
  messages: Messages;
  /** The names of the keys that are saved; their values never reach this section. */
  keysSet: ReadonlySet<string>;
  onSave: (envVar: string, value: string) => void;
  onRemove: (envVar: string) => void;
  reach: Reach;
}

/** The API keys, one row each: its state, a password field with Save, Remove when saved, and where to get it. */
export function SettingsKeys({ plugins, messages, keysSet, onSave, onRemove, reach }: SettingsKeysProps) {
  const text = messages.setup.settings;
  const dialog = messages.setup.dialog;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const credentials = plugins.flatMap((plugin) => plugin.credentials.map((credential) => ({ plugin, credential })));
  return (
    <>
      <p class="setting-hint">{text.keysHint}</p>
      {credentials.length === 0 && <p class="empty">{text.noKeys}</p>}
      {credentials.map(({ plugin, credential }) => {
        const set = keysSet.has(credential.envVar);
        const draft = drafts[credential.envVar] ?? "";
        const name = text.keyInput(credential.label, plugin.label);
        const state = set ? dialog.keyStates.saved : credential.required ? dialog.keyStates.required : dialog.keyStates.optional;
        const remove = (
          <button type="button" class="plain" aria-label={`${text.keyRemove}: ${name}`} onClick={() => onRemove(credential.envVar)}>
            {text.keyRemove}
          </button>
        );
        const save = (event: Event) => {
          event.preventDefault();
          if (draft.trim() === "") return;
          setDrafts((current) => ({ ...current, [credential.envVar]: "" }));
          onSave(credential.envVar, draft.trim());
        };
        const detail = (
          <p class="setting-hint">
            <span class="tag" data-state={set ? "saved" : credential.required ? "required" : "optional"}>
              {state}
            </span>
          </p>
        );
        if (!reaches(plugin, reach)) {
          // The transport never calls this source, so a key for it would never be used: no field, only where it works.
          return (
            <div class="key-row" data-key={credential.envVar} key={credential.envVar}>
              <SettingRow title={name} hint={text.keyDesktopOnly} detail={detail}>
                {set && remove}
              </SettingRow>
            </div>
          );
        }
        return (
          <form class="key-row" data-key={credential.envVar} key={credential.envVar} onSubmit={save}>
            <SettingRow title={name} hint={credential.hint} detail={detail}>
              <input
                type="password"
                aria-label={name}
                autocomplete="off"
                spellcheck={false}
                value={draft}
                onInput={(event) => setDrafts((current) => ({ ...current, [credential.envVar]: (event.currentTarget as HTMLInputElement).value }))}
              />
              <button type="submit">{text.keySave}</button>
              {set && remove}
              <a href={credential.howToGetUrl} target="_blank" rel="noopener noreferrer" aria-label={dialog.keyWhereFor(credential.label, plugin.label)}>
                {dialog.keyWhere}
              </a>
            </SettingRow>
          </form>
        );
      })}
    </>
  );
}
