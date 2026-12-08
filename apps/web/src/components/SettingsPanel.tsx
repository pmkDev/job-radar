import type { SourcePlugin, SourceSettings } from "@job-radar/core";
import { useState } from "preact/hooks";
import { COLOR_SCHEME_CHOICES, parseColorSchemeChoice, type ColorSchemeSwitch } from "../color-scheme.js";
import type { Messages } from "../i18n/en.js";
import { LANGUAGE_NAMES, LANGUAGES, parseLanguageChoice, type LanguageSwitch } from "../i18n/language.js";
import { noticeOf } from "../source-notices.js";
import { defaultFreshnessMs, isEnabled, MAX_FRESHNESS_HOURS, type RadarSettings } from "../radar-settings.js";
import { reaches, type Reach } from "../radar.js";
import "./setup.css";

interface SettingsPanelProps {
  plugins: readonly SourcePlugin[];
  messages: Messages;
  settings: RadarSettings;
  /** The names of the keys that are saved; their values never reach this panel. */
  keysSet: ReadonlySet<string>;
  /** A message about the last import or save; undefined when there is none. */
  notice?: { kind: "info" | "problem"; text: string } | undefined;
  onChange: (change: (current: RadarSettings) => RadarSettings) => void;
  onSaveKey: (envVar: string, value: string) => void;
  onRemoveKey: (envVar: string) => void;
  onReopenSetup: () => void;
  onExport: () => void;
  onImport: (text: string) => void;
  /** Called when a chosen file cannot be read. */
  onImportUnreadable: () => void;
  onClose: () => void;
  /** The language switch; without it the language is not changeable here. */
  language?: LanguageSwitch | undefined;
  /** The colour scheme switch. */
  colorScheme: ColorSchemeSwitch;
  /** Which sources the app's transport can call; the others are marked. */
  reach: Reach;
}

interface NumberFieldProps {
  label: string;
  value: number | undefined;
  placeholder: string;
  min: number;
  max: number | undefined;
  onCommit: (value: number | undefined) => void;
  onInvalid: () => void;
}

/** A whole number; empty means "the default". */
function NumberField({ label, value, placeholder, min, max, onCommit, onInvalid }: NumberFieldProps) {
  const change = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const typed = input.value.trim();
    if (typed === "") return onCommit(undefined);
    const number = Number(typed);
    if (!Number.isInteger(number) || number < min || (max !== undefined && number > max)) {
      // The rejected text must not look like the stored setting.
      input.value = value === undefined ? "" : String(value);
      return onInvalid();
    }
    onCommit(number);
  };
  return <input type="number" aria-label={label} min={min} {...(max === undefined ? {} : { max })} placeholder={placeholder} value={value ?? ""} onChange={change} />;
}

/** The sources (on or off, freshness window, maximum age, page limit), the API keys, and the settings file. */
export function SettingsPanel({ plugins, messages, settings, keysSet, notice, onChange, onSaveKey, onRemoveKey, onReopenSetup, onExport, onImport, onImportUnreadable, onClose, language, colorScheme, reach }: SettingsPanelProps) {
  const text = messages.setup.settings;
  const [rangeProblem, setRangeProblem] = useState<string | undefined>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const setSource = (id: string, name: keyof SourceSettings, value: number | undefined) => {
    setRangeProblem(undefined);
    onChange((current) => {
      const { [id]: previous, ...others } = current.sourceSettings;
      const { [name]: _removed, ...rest } = previous ?? {};
      const next: SourceSettings = value === undefined ? rest : { ...rest, [name]: value };
      return { ...current, sourceSettings: Object.keys(next).length > 0 ? { ...others, [id]: next } : others };
    });
  };
  const setFreshness = (id: string, hours: number | undefined) => {
    setRangeProblem(undefined);
    onChange((current) => {
      const { [id]: _removed, ...others } = current.freshnessHours;
      return { ...current, freshnessHours: hours === undefined ? others : { ...others, [id]: hours } };
    });
  };
  const toggle = (plugin: SourcePlugin) =>
    onChange((current) => {
      const on = new Set(plugins.filter((candidate) => isEnabled(current, candidate)).map(({ id }) => id));
      if (!on.delete(plugin.id)) on.add(plugin.id);
      return { ...current, sources: plugins.map(({ id }) => id).filter((id) => on.has(id)) };
    });
  const readFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) file.text().then(onImport, onImportUnreadable);
  };
  const credentials = plugins.flatMap((plugin) => plugin.credentials.map((credential) => ({ plugin, credential })));
  return (
    <section class="settings" aria-label={text.title}>
      <h2>{text.title}</h2>
      {notice && (
        <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
          {notice.text}
        </p>
      )}
      {rangeProblem !== undefined && (
        <p class="problem" role="alert">
          {rangeProblem}
        </p>
      )}
      <label class="color-scheme">
        {text.colorScheme}
        <select
          value={colorScheme.choice}
          onChange={(event) => {
            const choice = parseColorSchemeChoice(event.currentTarget.value);
            if (choice) colorScheme.onChange(choice);
          }}
        >
          {COLOR_SCHEME_CHOICES.map((choice) => (
            <option value={choice} key={choice}>
              {text.colorSchemes[choice]}
            </option>
          ))}
        </select>
      </label>
      {language && (
        <label class="language">
          {text.language}
          <select
            value={language.choice}
            onChange={(event) => {
              const choice = parseLanguageChoice(event.currentTarget.value);
              if (choice) language.onChange(choice);
            }}
          >
            <option value="auto">{text.languageAuto}</option>
            {LANGUAGES.map((id) => (
              <option value={id} key={id} lang={id}>
                {LANGUAGE_NAMES[id]}
              </option>
            ))}
          </select>
        </label>
      )}
      <h3>{text.sources}</h3>
      <div class="table-scroll" role="region" aria-label={text.sources} tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th>{text.source}</th>
            <th>{text.enabled}</th>
            <th>{text.freshness}</th>
            <th>{text.maxAge}</th>
            <th>{text.maxPages}</th>
          </tr>
        </thead>
        <tbody>
          {plugins.map((plugin) => {
            const own = settings.sourceSettings[plugin.id];
            const limits = plugin.settings;
            const notice = noticeOf(plugin.id);
            const invalid = (name: string, min: number, max: number | undefined) => () => setRangeProblem(text.outOfRange(name, min, max));
            return (
              <tr key={plugin.id} data-source={plugin.id}>
                <th scope="row">
                  {plugin.label}
                  {plugin.official ? "" : ` (${messages.setup.assistant.unofficial})`}
                  {!reaches(plugin, reach) && <small class="muted"> {messages.setup.assistant.notInBrowser}</small>}
                  {notice && <small class="muted notice"> {messages.sourceNotices[notice]}</small>}
                </th>
                <td>
                  <input type="checkbox" aria-label={`${text.enabled}: ${plugin.label}`} checked={isEnabled(settings, plugin)} onChange={() => toggle(plugin)} />
                </td>
                <td>
                  <NumberField
                    label={`${text.freshness}: ${plugin.label}`}
                    value={settings.freshnessHours[plugin.id]}
                    placeholder={text.defaultValue(defaultFreshnessMs(plugin) / 3_600_000)}
                    min={0}
                    max={MAX_FRESHNESS_HOURS}
                    onCommit={(value) => setFreshness(plugin.id, value)}
                    onInvalid={invalid(text.freshness, 0, MAX_FRESHNESS_HOURS)}
                  />
                </td>
                <td>
                  <NumberField
                    label={`${text.maxAge}: ${plugin.label}`}
                    value={own?.maxAgeDays}
                    placeholder={limits?.maxAgeDays?.default === undefined ? "" : text.defaultValue(limits.maxAgeDays.default)}
                    min={0}
                    max={limits?.maxAgeDays?.max}
                    onCommit={(value) => setSource(plugin.id, "maxAgeDays", value)}
                    onInvalid={invalid(text.maxAge, 0, limits?.maxAgeDays?.max)}
                  />
                </td>
                <td>
                  <NumberField
                    label={`${text.maxPages}: ${plugin.label}`}
                    value={own?.maxPages}
                    placeholder={limits?.maxPages?.default === undefined ? "" : text.defaultValue(limits.maxPages.default)}
                    min={1}
                    max={limits?.maxPages?.max}
                    onCommit={(value) => setSource(plugin.id, "maxPages", value)}
                    onInvalid={invalid(text.maxPages, 1, limits?.maxPages?.max)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>

      <h3>{text.keys}</h3>
      <p>{text.keysHint}</p>
      {credentials.length === 0 && <p>{text.noKeys}</p>}
      <ul class="setup-sources">
        {credentials.map(({ plugin, credential }) => {
          const set = keysSet.has(credential.envVar);
          const draft = drafts[credential.envVar] ?? "";
          const save = (event: Event) => {
            event.preventDefault();
            if (draft.trim() === "") return;
            setDrafts((current) => ({ ...current, [credential.envVar]: "" }));
            onSaveKey(credential.envVar, draft.trim());
          };
          if (!reaches(plugin, reach)) {
            // The transport never calls this source, so a key for it would never be used: no field, only where it works.
            return (
              <li key={credential.envVar}>
                {text.keyInput(credential.label, plugin.label)} <span class="muted">{text.keyDesktopOnly}</span>
                {set && (
                  <>
                    {" "}
                    <button type="button" aria-label={`${text.keyRemove}: ${credential.label} (${plugin.label})`} onClick={() => onRemoveKey(credential.envVar)}>
                      {text.keyRemove}
                    </button>
                  </>
                )}
              </li>
            );
          }
          return (
            <li key={credential.envVar}>
              <form onSubmit={save}>
                <label>
                  {text.keyInput(credential.label, plugin.label)}{" "}
                  <input
                    type="password"
                    autocomplete="off"
                    spellcheck={false}
                    value={draft}
                    onInput={(event) => setDrafts((current) => ({ ...current, [credential.envVar]: (event.currentTarget as HTMLInputElement).value }))}
                  />
                </label>{" "}
                <span class="muted">{set ? text.keySet : text.keyNotSet}</span> <button type="submit">{text.keySave}</button>
                {set && (
                  <>
                    {" "}
                    <button type="button" aria-label={`${text.keyRemove}: ${credential.label} (${plugin.label})`} onClick={() => onRemoveKey(credential.envVar)}>
                      {text.keyRemove}
                    </button>
                  </>
                )}
              </form>
            </li>
          );
        })}
      </ul>
      <p>
        <button type="button" onClick={onReopenSetup}>
          {text.reopenSetup}
        </button>
      </p>

      <h3>{text.files}</h3>
      <p>{text.filesHint}</p>
      <p class="company-files">
        <button type="button" onClick={onExport}>
          {text.export}
        </button>
        <label class="file-button">
          {text.import}
          <input type="file" accept="application/json,.json" onChange={readFile} />
        </label>
      </p>
      <p>
        <button type="button" onClick={onClose}>
          {text.close}
        </button>
      </p>
    </section>
  );
}
