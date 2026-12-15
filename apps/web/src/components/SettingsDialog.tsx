import type { ProfileStore, RiskWeightRow, SourcePlugin, TelemetryStore } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { ColorSchemeSwitch } from "../color-scheme.js";
import type { Messages } from "../i18n/en.js";
import type { LanguageSwitch } from "../i18n/language.js";
import type { ProfileSession } from "../profile-session.js";
import type { Reach } from "../radar.js";
import type { StoredRiskWeights } from "../risk-weights-store.js";
import type { KeyValueStore } from "../view-settings.js";
import { CompanyPanel } from "./CompanyPanel.js";
import { Icon } from "./Icon.js";
import "./setup.css";
import { SettingsAi } from "./SettingsAi.js";
import { SettingsAiTasks } from "./SettingsAiTasks.js";
import { SettingsAppearance } from "./SettingsAppearance.js";
import { SettingsApplications } from "./SettingsApplications.js";
import { SettingsBackup } from "./SettingsBackup.js";
import { SettingsData } from "./SettingsData.js";
import { SettingsPatterns } from "./SettingsPatterns.js";
import { PrivacyProvider } from "./PrivacyLink.js";
import { SettingsPrivacy } from "./SettingsPrivacy.js";
import { SettingsTelemetry } from "./SettingsTelemetry.js";
import { SettingsRiskWeights } from "./SettingsRiskWeights.js";
import { SettingsProfile } from "./SettingsProfile.js";
import { ProfileEditorPrototype, profilePrototypeVariant } from "./prototype/ProfileEditorPrototype.js";
import { SettingsVariants } from "./SettingsVariants.js";
import { SettingsKeys } from "./SettingsKeys.js";
import { SettingsSources } from "./SettingsSources.js";
import type { BrowserModel } from "../browser-embedder.js";
import type { Backup } from "./use-backup.js";
import type { useSetup } from "./use-setup.js";

export const SETTINGS_SECTIONS = ["appearance", "sources", "keys", "ai", "aiTasks", "telemetry", "profile", "variants", "applications", "patterns", "riskWeights", "companies", "data", "privacy"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

interface SettingsDialogProps {
  messages: Messages;
  /** The section the dialog opens on. */
  initial: SettingsSection;
  /** The sources the app knows; without them the sections for sources, keys and data are left out. */
  plugins: readonly SourcePlugin[] | undefined;
  setup: ReturnType<typeof useSetup>;
  language?: LanguageSwitch | undefined;
  colorScheme: ColorSchemeSwitch;
  reach: Reach;
  /** What the company list needs: the props of the company panel, apart from the messages. */
  companies: Omit<Parameters<typeof CompanyPanel>[0], "messages">;
  /** Where the profile is kept; without it the profile section is left out. */
  profile?: { store: ProfileStore; newId?: () => string; session?: ProfileSession } | undefined;
  /** Export and import of all data and of the profile; without it the data section offers the settings file only. */
  backup?: Backup | undefined;
  /** The model that runs in the browser, for the embedding task; without it the AI tasks page shows no download. */
  browserModel?: BrowserModel | undefined;
  /** Whether the app has an application log; without it the section for the no-answer period is left out. */
  applications?: boolean | undefined;
  /** Where the demotion patterns are kept; they belong to the application log, so the section needs `applications` as well. */
  patternStorage?: KeyValueStore | undefined;
  /** The weight table of the employer risk in force, and how a changed table is kept and made to apply; without it the section for the risk weights is left out. */
  riskWeights?: { weights: StoredRiskWeights; onChange: (table: readonly RiskWeightRow[]) => void } | undefined;
  /** Where the telemetry records are kept, and how a file is saved; without the store the telemetry section is left out. */
  telemetry?: { store: TelemetryStore; saveFile?: ((name: string, text: string) => void) | undefined; now: () => number } | undefined;
  /** Starts the setup assistant, which replaces the dialog. */
  onReopenSetup: () => void;
  onClose: () => void;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Lower case without accents, so that a search for "farbe" finds "Farbe" and "Einrichtung" finds "einrichtung". */
function plain(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * The settings in a centred dialog over the app: a search field and the list of sections on the left, the rows of the
 * chosen section on the right. Focus moves into it when it opens, stays inside while it is open and goes back to where
 * it came from when it closes; Esc, the close button and a click beside the dialog close it.
 */
export function SettingsDialog({ messages, initial, plugins, setup, language, colorScheme, reach, companies, profile, backup, browserModel, applications, patternStorage, riskWeights, telemetry, onReopenSetup, onClose }: SettingsDialogProps) {
  const text = messages.setup.dialog;
  const titleId = useId();
  const headingId = useId();
  const profileHeadingId = useId();
  const variantsHeadingId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [selected, setSelected] = useState<SettingsSection>(initial);
  const [query, setQuery] = useState("");
  // Where the privacy page was opened from by a notice: the page offers the way back, and focus returns to the link.
  const [origin, setOrigin] = useState<{ section: SettingsSection; trigger: HTMLElement } | undefined>();
  const privacyBack = useRef<HTMLButtonElement>(null);
  // A press that starts inside the dialog and ends on the backdrop (selecting text) is not a click beside the dialog.
  const pressedInside = useRef(false);

  useEffect(() => {
    const before = document.activeElement;
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close.current();
    };
    // Whatever takes focus outside the dialog while it is open is brought back in.
    const onFocusIn = (event: FocusEvent) => {
      const root = dialog.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) root.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const keepFocusInside = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !dialog.current) return;
    const focusable = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return event.preventDefault();
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const available = SETTINGS_SECTIONS.filter((id) => {
    if (id === "profile" || id === "variants") return plugins !== undefined && profile !== undefined;
    if (id === "patterns") return plugins !== undefined && applications === true;
    if (id === "applications") return plugins !== undefined && applications === true;
    if (id === "riskWeights") return plugins !== undefined && riskWeights !== undefined;
    if (id === "telemetry") return plugins !== undefined && telemetry !== undefined;
    return plugins !== undefined || id === "appearance" || id === "companies" || id === "privacy";
  });
  // What a section is found by: its name, its keywords and the names inside it.
  const searchable = (id: SettingsSection): string =>
    plain(
      [
        text.sections[id],
        text.keywords[id],
        ...(id === "sources" ? (plugins ?? []).map(({ label }) => label) : []),
        ...(id === "keys" ? (plugins ?? []).flatMap((plugin) => plugin.credentials.map(({ label }) => `${label} ${plugin.label}`)) : []),
        ...(id === "ai" ? Object.values(text.ai.providers) : []),
        ...(id === "aiTasks" ? Object.values(text.aiTasks.tasks) : []),
        ...(id === "profile" ? Object.values(text.profile.lists) : []),
        ...(id === "companies" ? companies.companies.map(({ name, slug }: CompanyEntry) => `${name ?? ""} ${slug}`) : []),
      ].join(" "),
    );
  const words = plain(query).split(/\s+/).filter((word) => word !== "");
  const visible = available.filter((id) => words.every((word) => searchable(id).includes(word)));
  const shown = visible.includes(selected) ? selected : visible[0];
  const notice = shown !== undefined && shown !== "companies" && shown !== "privacy" ? setup.notice : undefined;

  const openPrivacy = (trigger: HTMLElement) => {
    // A search that hides the page would keep the dialog on the section of the notice.
    setQuery("");
    setOrigin({ section: shown ?? selected, trigger });
    setSelected("privacy");
  };
  // Arriving from a notice, focus goes to the way back: the link it came from is hidden with its section.
  useEffect(() => {
    if (shown === "privacy" && origin) privacyBack.current?.focus();
  }, [shown, origin]);
  const back = () => {
    if (!origin) return;
    const { section, trigger } = origin;
    setOrigin(undefined);
    setSelected(section);
    // The section is shown again after this render; the link may be gone (the notice has been answered meanwhile).
    setTimeout(() => {
      if (trigger.isConnected) trigger.focus();
      else dialog.current?.querySelector<HTMLElement>(`[data-section="${section}"] h3`)?.focus();
    }, 0);
  };

  return (
    <PrivacyProvider value={openPrivacy}>
    <div
      class="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) pressedInside.current = false;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pressedInside.current) onClose();
        pressedInside.current = false;
      }}
    >
      <div
        class="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={dialog}
        onKeyDown={keepFocusInside}
        onMouseDown={() => {
          pressedInside.current = true;
        }}
      >
        <header class="dialog-header">
          <h2 id={titleId}>{messages.setup.settings.title}</h2>
          <button type="button" class="icon-button" aria-label={messages.setup.settings.close} title={messages.setup.settings.close} onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div class="dialog-side">
          <input
            type="search"
            class="dialog-search"
            aria-label={text.searchLabel}
            placeholder={text.searchPlaceholder}
            value={query}
            onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
          />
          <nav aria-label={text.sectionsLabel}>
            {visible.map((id) => (
              <button type="button" class="section-item" key={id} aria-current={id === shown ? "true" : undefined} onClick={() => {
                  setOrigin(undefined);
                  setSelected(id);
                }}>
                {text.sections[id]}
              </button>
            ))}
          </nav>
        </div>
        <div class="dialog-content">
          {shown === undefined && (
            <p class="empty" role="status">
              {text.noMatch}
            </p>
          )}
          {shown !== undefined && shown !== "profile" && shown !== "variants" && (
            <section class="settings-section" data-section={shown} aria-labelledby={headingId}>
              <h3 id={headingId} tabIndex={-1}>{text.sections[shown]}</h3>
              {notice && (
                <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
                  {notice.text}
                </p>
              )}
              {shown === "appearance" && <SettingsAppearance messages={messages} colorScheme={colorScheme} language={language} />}
              {shown === "sources" && plugins && <SettingsSources plugins={plugins} messages={messages} settings={setup.settings} onChange={setup.changeSettings} reach={reach} />}
              {shown === "keys" && plugins && (
                <SettingsKeys plugins={plugins} messages={messages} keysSet={setup.keysSet} onSave={setup.saveKey} onRemove={setup.removeKey} reach={reach} />
              )}
              {shown === "applications" && <SettingsApplications messages={messages} days={setup.settings.noAnswerDays} onChange={setup.changeSettings} />}
              {shown === "riskWeights" && riskWeights && <SettingsRiskWeights messages={messages} weights={riskWeights.weights} onChange={riskWeights.onChange} />}
              {shown === "patterns" && <SettingsPatterns messages={messages} storage={patternStorage} />}
              {shown === "ai" && <SettingsAi messages={messages} ai={setup.ai} />}
              {shown === "aiTasks" && <SettingsAiTasks messages={messages} tasks={setup.aiTasks} browserModel={browserModel} />}
              {shown === "telemetry" && telemetry && <SettingsTelemetry messages={messages} store={telemetry.store} saveFile={telemetry.saveFile} now={telemetry.now} />}
              {shown === "companies" && <CompanyPanel messages={messages} {...companies} />}
              {shown === "data" && (
                <SettingsData messages={messages} onExport={setup.exportFile} onImport={setup.importFile} onImportUnreadable={setup.importUnreadable} onReopenSetup={onReopenSetup} />
              )}
              {shown === "data" && backup && <SettingsBackup messages={messages} backup={backup} />}
              {shown === "privacy" && origin && (
                <p>
                  <button type="button" class="plain" data-action="privacy-back" ref={privacyBack} onClick={back}>
                    {text.privacy.back(text.sections[origin.section])}
                  </button>
                </p>
              )}
              {shown === "privacy" && <SettingsPrivacy messages={messages} />}
            </section>
          )}
          {/* Stays mounted while another section is shown, so that a review in progress is not lost on the way to check a key. */}
          {profile && plugins && (
            <section class="settings-section" data-section="variants" aria-labelledby={variantsHeadingId} hidden={shown !== "variants"}>
              <h3 id={variantsHeadingId} tabIndex={-1}>{text.sections.variants}</h3>
              {shown === "variants" && notice && (
                <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
                  {notice.text}
                </p>
              )}
              {/* Stays mounted as well, so that a variant form in progress is not lost on a section switch. */}
              <SettingsVariants messages={messages} store={profile.store} tasks={setup.aiTasks} active={shown === "variants"} session={profile.session} />
            </section>
          )}
          {profile && plugins && (
            <section class="settings-section" data-section="profile" aria-labelledby={profileHeadingId} hidden={shown !== "profile"}>
              <h3 id={profileHeadingId} tabIndex={-1}>{text.sections.profile}</h3>
              {shown === "profile" && notice && (
                <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
                  {notice.text}
                </p>
              )}
              {/* PROTOTYPE: `?variant=` on the development server swaps in the profile editor variants. */}
              {profilePrototypeVariant() !== undefined ? (
                <ProfileEditorPrototype store={profile.store} initial={profilePrototypeVariant() ?? "A"} />
              ) : (
                <SettingsProfile messages={messages} store={profile.store} tasks={setup.aiTasks} session={profile.session} {...(profile.newId ? { newId: profile.newId } : {})} />
              )}
            </section>
          )}
        </div>
      </div>
    </div>
    </PrivacyProvider>
  );
}
