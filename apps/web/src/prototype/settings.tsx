/* PROTOTYPE (throwaway): the settings as a dialog with a section list, in the style of a desktop app's settings. */
import type { SourcePlugin, SourceSettings } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { LANGUAGE_NAMES, LANGUAGES, parseLanguageChoice, type LanguageSwitch } from "../i18n/language.js";
import { noticeOf } from "../source-notices.js";
import { defaultFreshnessMs, isEnabled, MAX_FRESHNESS_HOURS } from "../radar-settings.js";
import { reaches, type Reach } from "../radar.js";
import type { useSetup } from "../components/use-setup.js";
import { Icon, setThemeChoice, useThemeChoice, type ThemeChoice } from "./parts.js";

export interface SettingsApi {
  setup: ReturnType<typeof useSetup>;
  plugins: readonly SourcePlugin[];
  language: LanguageSwitch | undefined;
  reach: Reach;
}

export type SettingsSection = "appearance" | "sources" | "keys" | "companies" | "data";

const SECTIONS: readonly { id: SettingsSection; label: string; icon: string }[] = [
  { id: "appearance", label: "Darstellung", icon: "layers" },
  { id: "sources", label: "Quellen", icon: "radar" },
  { id: "keys", label: "API-Schlüssel", icon: "settings" },
  { id: "companies", label: "Firmen", icon: "building" },
  { id: "data", label: "Daten & Einrichtung", icon: "inbox" },
];

function Row({ title, hint, badges = [], children }: { title: string; hint?: string | undefined; badges?: string[]; children?: preact.ComponentChildren }) {
  return (
    <div class="pT-row">
      <div class="pT-row-text">
        <span class="pT-row-title">
          {title}
          {badges.map((badge) => (
            <span class="pT-badge" key={badge}>
              {badge}
            </span>
          ))}
        </span>
        {hint && <span class="pT-row-hint">{hint}</span>}
      </div>
      {children && <div class="pT-row-control">{children}</div>}
    </div>
  );
}

function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button type="button" role="switch" class="pT-switch" aria-checked={checked} aria-label={label} onClick={onChange}>
      <span />
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly [T, string][]; onChange: (value: T) => void; label: string }) {
  return (
    <div class="pT-segmented" role="radiogroup" aria-label={label}>
      {options.map(([key, name]) => (
        <button type="button" role="radio" key={key} aria-checked={value === key} onClick={() => onChange(key)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** A whole number; empty means "the default"; a rejected entry is reset and reported. */
function NumberInput({ label, value, placeholder, min, max, onCommit, onInvalid }: { label: string; value: number | undefined; placeholder: string; min: number; max: number | undefined; onCommit: (value: number | undefined) => void; onInvalid: () => void }) {
  return (
    <input
      class="pT-number"
      type="number"
      aria-label={label}
      min={min}
      {...(max === undefined ? {} : { max })}
      placeholder={placeholder}
      value={value ?? ""}
      onChange={(event) => {
        const input = event.currentTarget;
        const typed = input.value.trim();
        if (typed === "") return onCommit(undefined);
        const number = Number(typed);
        if (!Number.isInteger(number) || number < min || (max !== undefined && number > max)) {
          input.value = value === undefined ? "" : String(value);
          return onInvalid();
        }
        onCommit(number);
      }}
    />
  );
}

function Appearance({ messages, language }: { messages: Messages; language: LanguageSwitch | undefined }) {
  const theme = useThemeChoice();
  const text = messages.setup.settings;
  return (
    <>
      <h3>Darstellung</h3>
      <Row title="Farbschema" hint="„Papier“ ist hell, warm und setzt Stellentexte in Serifen; „System“ folgt deinem Betriebssystem.">
        <Segmented<ThemeChoice>
          label="Farbschema"
          value={theme}
          options={[
            ["light", "Hell"],
            ["dark", "Dunkel"],
            ["paper", "Papier"],
            ["system", "System"],
          ]}
          onChange={setThemeChoice}
        />
      </Row>
      {language && (
        <Row title={text.language} hint="Gilt für die Oberfläche; Stellentexte bleiben in ihrer Sprache.">
          <select
            class="pT-select"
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
        </Row>
      )}
    </>
  );
}

function Sources({ api, messages, onProblem }: { api: SettingsApi; messages: Messages; onProblem: (text: string | undefined) => void }) {
  const { setup, plugins, reach } = api;
  const text = messages.setup.settings;
  const [open, setOpen] = useState<string | undefined>();
  const { settings } = setup;
  const toggle = (plugin: SourcePlugin) =>
    setup.changeSettings((current) => {
      const on = new Set(plugins.filter((candidate) => isEnabled(current, candidate)).map(({ id }) => id));
      if (!on.delete(plugin.id)) on.add(plugin.id);
      return { ...current, sources: plugins.map(({ id }) => id).filter((id) => on.has(id)) };
    });
  const setSource = (id: string, name: keyof SourceSettings, value: number | undefined) => {
    onProblem(undefined);
    setup.changeSettings((current) => {
      const { [id]: previous, ...others } = current.sourceSettings;
      const { [name]: _removed, ...rest } = previous ?? {};
      const next: SourceSettings = value === undefined ? rest : { ...rest, [name]: value };
      return { ...current, sourceSettings: Object.keys(next).length > 0 ? { ...others, [id]: next } : others };
    });
  };
  const setFreshness = (id: string, hours: number | undefined) => {
    onProblem(undefined);
    setup.changeSettings((current) => {
      const { [id]: _removed, ...others } = current.freshnessHours;
      return { ...current, freshnessHours: hours === undefined ? others : { ...others, [id]: hours } };
    });
  };
  const groups = [
    { title: "Job-Boards", hint: "Fragen die Boards der Firmen in deiner Firmenliste ab.", plugins: plugins.filter(({ kind }) => kind === "board") },
    { title: "Jobbörsen", hint: "Durchsuchen ganze Märkte, unabhängig von deiner Firmenliste.", plugins: plugins.filter(({ kind }) => kind === "aggregator") },
  ];
  return (
    <>
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <p class="pT-intro">{group.hint}</p>
          {group.plugins.map((plugin) => {
            const own = settings.sourceSettings[plugin.id];
            const limits = plugin.settings;
            const notice = noticeOf(plugin.id);
            const browser = reaches(plugin, reach);
            const freshness = settings.freshnessHours[plugin.id] ?? defaultFreshnessMs(plugin) / 3_600_000;
            const invalid = (name: string, min: number, max: number | undefined) => () => onProblem(text.outOfRange(name, min, max));
            const badges = [...(plugin.official ? [] : ["Inoffiziell"]), ...(browser ? [] : ["Nur Desktop"]), ...(plugin.credentials.some(({ required }) => required) ? ["Schlüssel nötig"] : [])];
            const summary = [
              `Neu laden nach ${freshness} h`,
              ...(own?.maxAgeDays ?? limits?.maxAgeDays?.default ? [`max. ${own?.maxAgeDays ?? limits?.maxAgeDays?.default} Tage alt`] : []),
              ...(own?.maxPages ?? limits?.maxPages?.default ? [`${own?.maxPages ?? limits?.maxPages?.default} Seiten`] : []),
            ].join(" · ");
            return (
              <div class="pT-source" key={plugin.id} data-open={open === plugin.id || undefined}>
                <Row title={plugin.label} hint={notice ? `${summary} · ${messages.sourceNotices[notice]}` : summary} badges={badges}>
                  <button type="button" class="pT-link" aria-expanded={open === plugin.id} onClick={() => setOpen((current) => (current === plugin.id ? undefined : plugin.id))}>
                    Anpassen
                  </button>
                  <Switch checked={isEnabled(settings, plugin)} label={`${text.enabled}: ${plugin.label}`} onChange={() => toggle(plugin)} />
                </Row>
                {open === plugin.id && (
                  <div class="pT-advanced">
                    <label>
                      {text.freshness}
                      <NumberInput
                        label={`${text.freshness}: ${plugin.label}`}
                        value={settings.freshnessHours[plugin.id]}
                        placeholder={text.defaultValue(defaultFreshnessMs(plugin) / 3_600_000)}
                        min={0}
                        max={MAX_FRESHNESS_HOURS}
                        onCommit={(value) => setFreshness(plugin.id, value)}
                        onInvalid={invalid(text.freshness, 0, MAX_FRESHNESS_HOURS)}
                      />
                    </label>
                    <label>
                      {text.maxAge}
                      <NumberInput
                        label={`${text.maxAge}: ${plugin.label}`}
                        value={own?.maxAgeDays}
                        placeholder={limits?.maxAgeDays?.default === undefined ? "" : text.defaultValue(limits.maxAgeDays.default)}
                        min={0}
                        max={limits?.maxAgeDays?.max}
                        onCommit={(value) => setSource(plugin.id, "maxAgeDays", value)}
                        onInvalid={invalid(text.maxAge, 0, limits?.maxAgeDays?.max)}
                      />
                    </label>
                    <label>
                      {text.maxPages}
                      <NumberInput
                        label={`${text.maxPages}: ${plugin.label}`}
                        value={own?.maxPages}
                        placeholder={limits?.maxPages?.default === undefined ? "" : text.defaultValue(limits.maxPages.default)}
                        min={1}
                        max={limits?.maxPages?.max}
                        onCommit={(value) => setSource(plugin.id, "maxPages", value)}
                        onInvalid={invalid(text.maxPages, 1, limits?.maxPages?.max)}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}

function Keys({ api, messages }: { api: SettingsApi; messages: Messages }) {
  const { setup, plugins, reach } = api;
  const text = messages.setup.settings;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const credentials = plugins.flatMap((plugin) => plugin.credentials.map((credential) => ({ plugin, credential })));
  return (
    <>
      <h3>API-Schlüssel</h3>
      <p class="pT-intro">{text.keysHint}</p>
      {credentials.length === 0 && <p class="pT-intro">{text.noKeys}</p>}
      {credentials.map(({ plugin, credential }) => {
        const set = setup.keysSet.has(credential.envVar);
        const draft = drafts[credential.envVar] ?? "";
        const browser = reaches(plugin, reach);
        return (
          <Row key={credential.envVar} title={`${plugin.label}: ${credential.label}`} hint={browser ? credential.hint : text.keyDesktopOnly} badges={[set ? "Gespeichert" : credential.required ? "Erforderlich" : "Optional"]}>
            {browser && (
              <form
                class="pT-key"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (draft.trim() === "") return;
                  setDrafts((current) => ({ ...current, [credential.envVar]: "" }));
                  setup.saveKey(credential.envVar, draft.trim());
                }}
              >
                <input
                  class="pT-input"
                  type="password"
                  autocomplete="off"
                  spellcheck={false}
                  placeholder={set ? "••••••••" : "Schlüssel einfügen"}
                  aria-label={text.keyInput(credential.label, plugin.label)}
                  value={draft}
                  onInput={(event) => setDrafts((current) => ({ ...current, [credential.envVar]: event.currentTarget.value }))}
                />
                <button type="submit" class="p-button">
                  {text.keySave}
                </button>
              </form>
            )}
            {set && (
              <button type="button" class="pT-link danger" onClick={() => setup.removeKey(credential.envVar)}>
                {text.keyRemove}
              </button>
            )}
            {!set && (
              <a class="pT-link" href={credential.howToGetUrl} target="_blank" rel="noopener noreferrer">
                Woher? <Icon name="external" size={12} />
              </a>
            )}
          </Row>
        );
      })}
    </>
  );
}

function Data({ api, messages }: { api: SettingsApi; messages: Messages }) {
  const { setup } = api;
  const text = messages.setup.settings;
  return (
    <>
      <h3>Einstellungsdatei</h3>
      <Row title={text.export} hint={text.filesHint}>
        <button type="button" class="p-button" onClick={setup.exportFile}>
          {text.export}
        </button>
      </Row>
      <Row title={text.import} hint="Übernimmt Seitenlimit und Höchstalter je Quelle aus einer exportierten Datei.">
        <label class="p-button">
          Datei wählen
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (file) file.text().then(setup.importFile, setup.importUnreadable);
            }}
          />
        </label>
      </Row>
      <h3>Einrichtung</h3>
      <Row title={text.reopenSetup} hint="Führt noch einmal durch Quellen, Schlüssel und Firmenliste.">
        <button type="button" class="p-button" onClick={setup.reopenSetup}>
          Starten
        </button>
      </Row>
    </>
  );
}

/** The settings dialog; `section` is the one shown, `onSection` switches. */
export function SettingsDialog({ api, messages, section, onSection, onClose, companyPanel }: { api: SettingsApi; messages: Messages; section: SettingsSection; onSection: (section: SettingsSection) => void; onClose: () => void; companyPanel: preact.ComponentChildren }) {
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const notice = api.setup.notice;
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const shown = SECTIONS.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div class="pT-layer">
      <div class="p-backdrop" onClick={onClose} />
      <section class="pT" role="dialog" aria-label={messages.setup.settings.title}>
        <header class="pT-head">
          <h2>{messages.setup.settings.title}</h2>
          <button type="button" class="p-icon-button" onClick={onClose} aria-label={messages.setup.settings.close}>
            <Icon name="close" />
          </button>
        </header>
        <div class="pT-body">
          <nav class="pT-nav">
            <label class="pT-search">
              <Icon name="search" size={15} />
              <input type="search" placeholder="Suchen" value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
            </label>
            {shown.map(({ id, label, icon }) => (
              <button type="button" key={id} aria-current={section === id} onClick={() => onSection(id)}>
                <Icon name={icon} size={17} />
                {label}
              </button>
            ))}
          </nav>
          <div class="pT-content">
            {notice && (
              <p class={notice.kind === "problem" ? "p-alert" : "pT-notice"} role={notice.kind === "problem" ? "alert" : "status"}>
                {notice.text}
              </p>
            )}
            {problem && (
              <p class="p-alert" role="alert">
                {problem}
              </p>
            )}
            {section === "appearance" && <Appearance messages={messages} language={api.language} />}
            {section === "sources" && <Sources api={api} messages={messages} onProblem={setProblem} />}
            {section === "keys" && <Keys api={api} messages={messages} />}
            {section === "companies" && <div class="pT-companies">{companyPanel}</div>}
            {section === "data" && <Data api={api} messages={messages} />}
          </div>
        </div>
      </section>
    </div>
  );
}
