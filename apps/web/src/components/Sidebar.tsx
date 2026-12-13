import type { Messages } from "../i18n/en.js";
import { MARK_VIEWS, type MarkView } from "../mark-views.js";
import type { SourceLine } from "../radar.js";
import { Icon, type IconName } from "./Icon.js";
import { SourceStatusList } from "./SourceStatusList.js";

interface SidebarProps {
  messages: Messages;
  /** The id the menu button points to. */
  id: string;
  /** Whether the sidebar is open as a drawer; on wide screens it is always visible. */
  open: boolean;
  /** Gets the focus when the drawer opens. */
  drawerRef: { current: HTMLElement | null };
  /** Closes the drawer; a click on the backdrop beside it calls it. */
  onCloseDrawer: () => void;
  selected: MarkView;
  /** How many postings each list holds; undefined until the marks and jobs are known. */
  counts: Record<MarkView, number> | undefined;
  onSelect: (view: MarkView) => void;
  sources: readonly SourceLine[] | undefined;
  /** The ids of the selected sources. */
  selectedSources: readonly string[];
  onToggleSource: (source: string) => void;
  /** The role variants of the profile; the sidebar shows them only when there is at least one. */
  variants?: { items: readonly { id: string; label: string }[]; selected: string | undefined; onSelect: (id: string) => void } | undefined;
  /** The shortlist of the chosen role variant; without it (no profile) the sidebar has no such entry. */
  shortlist?: { open: boolean; onToggle: () => void } | undefined;
  companyCount: number;
  companiesOpen: boolean;
  onToggleCompanies: () => void;
  /** The application log; without it (no application store, as in the claude.ai artifact) the sidebar has no such entry. */
  applications?: { open: boolean; onToggle: () => void } | undefined;
  /** Without it (no sources to set up) the sidebar has no settings button. */
  settingsOpen?: boolean;
  onToggleSettings?: (() => void) | undefined;
}

const VIEW_ICONS: Record<MarkView, IconName> = { open: "inbox", interesting: "star", applied: "check", hidden: "hide", all: "layers" };

/**
 * The navigation that stays in place while the table scrolls: the lists, every source with its state, then companies and settings.
 * On narrow screens it is hidden until the menu button opens it as a drawer over the page.
 */
export function Sidebar({ messages, id, open, drawerRef, onCloseDrawer, selected, counts, onSelect, sources, selectedSources, onToggleSource, variants, shortlist, companyCount, companiesOpen, onToggleCompanies, settingsOpen = false, onToggleSettings, applications }: SidebarProps) {
  return (
    <>
      {open && <div class="drawer-backdrop" aria-hidden="true" onClick={onCloseDrawer} />}
      <aside class={open ? "sidebar open" : "sidebar"} id={id} aria-label={messages.layout.sidebar} tabIndex={-1} ref={drawerRef}>
        <span class="brand">
          <span class="logo">
            <Icon name="radar" size={18} />
          </span>
          {messages.appTitle}
        </span>
        <nav aria-label={messages.marks.views}>
          <p class="group">{messages.layout.lists}</p>
          {MARK_VIEWS.map((view) => (
            <button type="button" class="nav-item" key={view} aria-pressed={view === selected} onClick={() => onSelect(view)}>
              <Icon name={VIEW_ICONS[view]} size={16} />
              <span class="label">{messages.marks.viewNames[view]}</span>
              <span class="count">{counts?.[view]}</span>
            </button>
          ))}
        </nav>
        {variants && variants.items.length > 0 && (
          <nav aria-label={messages.layout.variants}>
            <p class="group">{messages.layout.variants}</p>
            {variants.items.map(({ id, label }) => (
              <button type="button" class="nav-item" key={id} data-variant={id} aria-pressed={id === variants.selected} onClick={() => variants.onSelect(id)}>
                <Icon name="target" size={16} />
                <span class="label">{label}</span>
              </button>
            ))}
            {shortlist && (
              <button type="button" class="nav-item" data-nav="shortlist" aria-pressed={shortlist.open} onClick={shortlist.onToggle}>
                <Icon name="shortlist" size={16} />
                <span class="label">{messages.shortlist.title}</span>
              </button>
            )}
          </nav>
        )}
        {sources && sources.length > 0 && (
          <div>
            <p class="group">{messages.sourcesLabel}</p>
            <SourceStatusList sources={sources} messages={messages} selected={selectedSources} onToggle={onToggleSource} />
          </div>
        )}
        <div class="bottom">
          {applications && (
            <button type="button" class="nav-item" data-nav="applications" aria-pressed={applications.open} onClick={applications.onToggle}>
              <Icon name="log" size={16} />
              <span class="label">{messages.applicationLog.title}</span>
            </button>
          )}
          <button type="button" class="nav-item" aria-pressed={companiesOpen} onClick={onToggleCompanies}>
            <Icon name="building" size={16} />
            <span class="label">{messages.companies.open}</span>
            <span class="count">{companyCount}</span>
          </button>
          {onToggleSettings && (
            <button type="button" class="nav-item" aria-pressed={settingsOpen} onClick={onToggleSettings}>
              <Icon name="settings" size={16} />
              <span class="label">{messages.setup.settingsOpen}</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
