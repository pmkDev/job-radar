/*
 * PROTOTYPE (throwaway, branch prototype/ui-redesign): four radically different layouts of the radar page,
 * switchable with ?variant= and a theme with ?theme=, from the floating bar at the bottom. Not for main.
 * Question: what should a more modern, less cluttered job-radar look like?
 */
import type { FindResult } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import type { ComponentChildren, JSX } from "preact";
import type { SettingsApi } from "./settings.js";
import { useEffect, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { FilterOptions, JobFilters } from "../job-filters.js";
import type { SortKey, SortState } from "../job-sort.js";
import type { MarkView, Posting } from "../mark-views.js";
import type { MarkKind } from "../marks.js";
import type { SourceLine } from "../radar.js";
import type { MarkActions } from "../components/JobTable.js";

/** Everything the App computed, handed to whichever layout is selected. */
export interface LayoutProps {
  messages: Messages;
  phase: { name: "loading" | "ready" | "failed"; message?: string };
  refresh: () => void;
  sources: readonly SourceLine[] | undefined;
  known: boolean;
  total: number;
  shown: readonly Posting[];
  listed: number;
  /** Sources chosen together (prototype only); empty for no such choice. */
  sourceSet: readonly string[];
  /** Adds a source to the choice, or removes it when it is in it. */
  toggleSource: (id: string) => void;
  /** Only the jobs of this company (prototype only). */
  companyFilter: string | undefined;
  setCompanyFilter: (company: string | undefined) => void;
  /** Every company with jobs in this load, most jobs first. */
  companyNames: readonly { name: string; count: number }[];
  /** Looks for a company's boards on the board systems; undefined where the app cannot search. */
  findBoards: ((query: string) => Promise<FindResult>) | undefined;
  /** Adds a company to the user's list, which reloads the jobs. */
  addCompany: (entry: CompanyEntry) => void;
  companyEntries: readonly CompanyEntry[];
  /** What the settings dialog needs; undefined without sources to set up (the snapshot view). */
  settingsApi: SettingsApi | undefined;
  /** Loads a posting's full text by row id. */
  loadText: ((id: string) => Promise<string>) | undefined;
  counts: Record<MarkView, number>;
  markView: MarkView;
  onSelectView: (view: MarkView) => void;
  filters: JobFilters;
  options: FilterOptions;
  changeFilters: (next: JobFilters) => void;
  resetFilters: () => void;
  activeFilterCount: number;
  sort: SortState;
  onSort: (key: SortKey) => void;
  marking: MarkActions | undefined;
  companyCount: number;
  companiesOpen: boolean;
  toggleCompanies: () => void;
  setupView: "assistant" | "settings" | "closed" | undefined;
  toggleSettings: (() => void) | undefined;
  closeSettings: (() => void) | undefined;
  /** Rendered pieces of the real app, placed wherever the layout wants them. */
  slots: {
    filterBar: ComponentChildren;
    jobTable: ComponentChildren;
    sourceList: ComponentChildren;
    companyPanel: ComponentChildren;
    setupPanels: ComponentChildren;
    problem: ComponentChildren;
    banner: ComponentChildren;
    footer: ComponentChildren;
  };
}

export const VARIANTS = [
  { key: "current", name: "Aktuell" },
  { key: "A", name: "Topbar (Clerk-artig)" },
  { key: "B", name: "Sidebar (Ashby-artig)" },
  { key: "C", name: "Feed mit Hamburger (YouTube-artig)" },
  { key: "D", name: "Inbox: Liste + Detail" },
] as const;

export const DETAIL_DESIGNS = [
  { key: "page", name: "Seite" },
  { key: "panel", name: "Seitenpanel" },
  { key: "split", name: "Split" },
  { key: "modal", name: "Zentriert" },
] as const;

export const THEMES = [
  ["light", "Light (Standard)"],
  ["dark", "Dark"],
  ["paper", "Papier (warm, Serifen)"],
  ["signal-violet", "Signal Violet · Mist Gray"],
  ["neon-orange", "Neon Orange · Porcelain"],
  ["cyber-teal", "Cyber Teal · Aqua Foam"],
  ["raspberry", "Raspberry · Pale Sky"],
  ["blueberry", "Blueberry · Cream Soda"],
  ["clay-brown", "Clay Brown · Soft Butter"],
  ["prompt-blue", "Prompt Blue · AI Green"],
  ["quantum-blue", "Quantum Blue · Ice Glass"],
  ["forest-graphite", "Forest Graphite · Acid Mint"],
  ["inkberry", "Inkberry · Peach"],
] as const;

const EVENT = "prototype:params";

export type ThemeChoice = "light" | "dark" | "paper" | "system";

const THEME_KEY = "job-radar.theme";

/** The colour scheme the user chose in the settings; "system" until they choose. */
export function readThemeChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" || stored === "paper" ? stored : "system";
  } catch {
    return "system";
  }
}

/** Saves the choice; a theme tried out from the prototype bar (?theme=) gives way to it. */
export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Without storage the choice holds for this visit only.
  }
  const url = new URL(location.href);
  url.searchParams.delete("theme");
  history.replaceState(history.state, "", url);
  window.dispatchEvent(new Event(EVENT));
}

export function useThemeChoice(): ThemeChoice {
  const [choice, setChoice] = useState(readThemeChoice);
  useEffect(() => {
    const update = () => setChoice(readThemeChoice());
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, []);
  return choice;
}

/** Whether the operating system asks for dark colours. */
export function useSystemDark(): boolean {
  const query = matchMedia("(prefers-color-scheme: dark)");
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const update = () => setDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return dark;
}

/** Lower case without accents, for comparing company names. */
export function foldName(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim();
}

/** Whether a job's company is the chosen one: "Ashby" matches "Ashby" and "Ashby Inc.", not "Cashby". */
export function sameCompany(company: string, chosen: string): boolean {
  const a = foldName(company);
  const b = foldName(chosen);
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

/** The layout without ?variant=; the tests keep the current one. */
export const DEFAULT_VARIANT = import.meta.env.MODE === "test" ? "current" : "A";

export function readParam(name: string, fallback: string): string {
  return new URLSearchParams(location.search).get(name) ?? fallback;
}

export function writeParam(name: string, value: string): void {
  const url = new URL(location.href);
  url.searchParams.set(name, value);
  history.replaceState(history.state, "", url);
  window.dispatchEvent(new Event(EVENT));
}

/** Sets (or, for undefined, removes) a param as a new history entry, so that the browser's back button undoes it. */
export function pushParam(name: string, value: string | undefined): void {
  const url = new URL(location.href);
  if (value === undefined) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  if (url.href === location.href) return;
  // The flag tells the detail view that the browser's back button leads to the list.
  history.pushState(value === undefined ? null : { detail: true }, "", url);
  window.dispatchEvent(new Event(EVENT));
}

/** A URL search param that re-renders on change. */
export function useParam(name: string, fallback: string): string {
  const [value, setValue] = useState(() => readParam(name, fallback));
  useEffect(() => {
    const update = () => setValue(readParam(name, fallback));
    window.addEventListener(EVENT, update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener("popstate", update);
    };
  }, [name]);
  return value;
}

const PATHS: Record<string, JSX.Element> = {
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  building: <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4M3 21h18" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />,
  check: <path d="m5 12 5 5L20 7" />,
  hide: <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 5 9 7a10 10 0 0 1-2.2 3.2M6.1 6.1C4.2 7.4 3 9.3 3 12c0 2 4 7 9 7a9.6 9.6 0 0 0 5-1.4" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  filter: <path d="M3 5h18M6 12h12M10 19h4" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  inbox: <path d="M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" />,
  layers: <path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  pin: (
    <>
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  radar: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <path d="M12 12 19 5" />
    </>
  ),
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg class="p-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

function hue(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/** A coloured square with the company's initial, so that rows are easy to scan. */
export function CompanyAvatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span class="p-avatar" style={{ "--h": hue(name), inlineSize: `${size}px`, blockSize: `${size}px`, fontSize: `${Math.round(size * 0.42)}px` }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

const MARK_ICONS: Record<MarkKind, string> = { interesting: "star", applied: "check", hidden: "hide" };
const MARK_KINDS: readonly MarkKind[] = ["interesting", "applied", "hidden"];

/** The three marks as icon toggles; `labelled` adds the words. */
export function MarkButtons({ posting, marking, messages, labelled = false }: { posting: Posting; marking: MarkActions | undefined; messages: Messages; labelled?: boolean }) {
  if (!marking) return null;
  return (
    <span class={labelled ? "p-marks labelled" : "p-marks"}>
      {MARK_KINDS.map((kind) => (
        <button
          type="button"
          key={kind}
          class="p-mark"
          data-kind={kind}
          aria-pressed={posting.mark?.kind === kind}
          aria-label={messages.marks.actionOn(kind, posting.row)}
          title={messages.marks.actions[kind]}
          onClick={(event) => {
            event.stopPropagation();
            marking.onToggle(posting, kind);
          }}
        >
          <Icon name={MARK_ICONS[kind]} size={16} />
          {labelled && <span>{messages.marks.actions[kind]}</span>}
        </button>
      ))}
    </span>
  );
}

/** A coloured dot per source state. */
export function StateDot({ state }: { state: SourceLine["state"] }) {
  return <span class="p-dot" data-state={state} aria-hidden="true" />;
}

/** "6 of 9 sources ok" with dots. */
export function SourceSummary({ sources }: { sources: readonly SourceLine[] | undefined }) {
  if (!sources) return null;
  const ran = sources.filter(({ state }) => state === "ok" || state === "partial" || state === "error");
  const ok = sources.filter(({ state }) => state === "ok").length;
  return (
    <span class="p-source-summary">
      <span class="p-dots">
        {sources.map((line) => (
          <StateDot key={line.source} state={line.state} />
        ))}
      </span>
      <span>
        {ok}/{ran.length} Quellen ok
      </span>
    </span>
  );
}

/** A panel sliding in from the side (or centred, for `modal`) over a backdrop. */
export function Sheet({ title, onClose, children, side = "end", wide = false }: { title: string; onClose: (() => void) | undefined; children: ComponentChildren; side?: "end" | "start" | "modal"; wide?: boolean }) {
  useEffect(() => {
    if (!onClose) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div class="p-sheet-layer" data-side={side}>
      <div class="p-backdrop" onClick={onClose} />
      <section class={wide ? "p-sheet wide" : "p-sheet"} role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          {onClose && (
            <button type="button" class="p-icon-button" onClick={onClose} aria-label="Schließen">
              <Icon name="close" />
            </button>
          )}
        </header>
        <div class="p-sheet-body">{children}</div>
      </section>
    </div>
  );
}

/** The status line: loading, failed, or the job count. */
export function statusText(p: LayoutProps): string {
  const { messages, phase } = p;
  if (phase.name === "loading") return messages.loading;
  if (phase.name === "failed") return messages.loadFailed(phase.message ?? "");
  return p.shown.length === p.listed ? messages.jobCount(p.shown.length) : messages.jobCountOf(p.shown.length, p.listed);
}

/** The setup assistant or settings, in a sheet; the companies in another. Shared by every new layout. */
export function Overlays(p: LayoutProps & { companiesSide?: "end" | "start" | "modal" }) {
  const { messages } = p;
  return (
    <>
      {p.setupView === "assistant" && (
        <Sheet title={messages.setup.settingsOpen} onClose={undefined} side="modal" wide>
          {p.slots.setupPanels}
        </Sheet>
      )}
      {p.setupView === "settings" && (
        <Sheet title={messages.setup.settingsOpen} onClose={p.closeSettings} wide>
          {p.slots.setupPanels}
        </Sheet>
      )}
      {p.companiesOpen && (
        <Sheet title={messages.companies.open} onClose={p.toggleCompanies} side={p.companiesSide ?? "end"} wide>
          {p.slots.companyPanel}
        </Sheet>
      )}
    </>
  );
}

export const SORT_KEYS: readonly SortKey[] = ["posted", "company", "title", "locations", "workModel", "compensation", "source"];

/** A compact sort select for layouts without column headers. */
export function SortSelect(p: LayoutProps) {
  const { columns } = p.messages;
  return (
    <label class="p-sort">
      <span>Sortieren</span>
      <select value={p.sort.key} onChange={(event) => p.onSort(event.currentTarget.value as SortKey)}>
        {SORT_KEYS.map((key) => (
          <option value={key} key={key}>
            {columns[key]}
          </option>
        ))}
      </select>
      <button type="button" class="p-icon-button" title="Richtung umkehren" onClick={() => p.onSort(p.sort.key)}>
        {p.sort.direction === "asc" ? "↑" : "↓"}
      </button>
    </label>
  );
}
