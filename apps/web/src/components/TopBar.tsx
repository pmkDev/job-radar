import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { Icon } from "./Icon.js";

interface TopBarProps {
  messages: Messages;
  /** The name of the selected list. */
  title: string;
  search: string;
  onSearch: (text: string) => void;
  /** The number of filters that narrow the list, for the badge on the filter icon. */
  activeFilters: number;
  filtersOpen: boolean;
  /** The id of the filter card, which the filter icon opens and closes. */
  filtersId: string;
  onToggleFilters: () => void;
  /** The job count, or that the jobs are loading or failed to load. */
  status: string;
  /** Whether `status` is the job count, which the bar drops on narrower screens; loading and failure stay. */
  statusIsCount: boolean;
  /** How old the loaded data is; undefined until something is loaded. */
  age: string | undefined;
  loading: boolean;
  onRefresh: () => void;
  /** The filter card, shown under the search field while it is open. */
  card?: ComponentChildren;
  /** The button that opens the sidebar on narrow screens. */
  menu?: ComponentChildren;
}

/** The slim bar above the table: the list's name, the search field with the filter icon, the job count, the data's age and the refresh icon. */
export function TopBar({ messages, title, search, onSearch, activeFilters, filtersOpen, filtersId, onToggleFilters, status, statusIsCount, age, loading, onRefresh, card, menu }: TopBarProps) {
  const toggle = useRef<HTMLButtonElement>(null);
  // Esc closes the card from anywhere in it, and the focus returns to the icon that opened it.
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !filtersOpen) return;
    onToggleFilters();
    toggle.current?.focus();
  };
  return (
    <header class="top-bar" onKeyDown={closeOnEscape}>
      {menu}
      <h1>{title}</h1>
      <div class="search-bar">
        <label class="search-field">
          <Icon name="search" size={16} />
          <input
            type="search"
            aria-label={messages.layout.searchLabel}
            placeholder={messages.layout.searchPlaceholder}
            value={search}
            onInput={(event) => onSearch(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          class="filter-toggle"
          ref={toggle}
          aria-label={messages.layout.filtersButton(activeFilters)}
          aria-expanded={filtersOpen}
          aria-controls={filtersOpen ? filtersId : undefined}
          onClick={onToggleFilters}
        >
          <Icon name="filter" size={16} />
          {activeFilters > 0 && (
            <span class="badge" aria-hidden="true">
              {activeFilters}
            </span>
          )}
        </button>
        {card}
      </div>
      <div class="status">
        <span class={statusIsCount ? "summary count" : "summary"} role="status">
          {status}
        </span>
        {age !== undefined && <span class="age">{age}</span>}
        <button type="button" class="icon-button refresh" aria-label={messages.refresh} title={messages.refresh} onClick={onRefresh} disabled={loading}>
          <span class={loading ? "spin" : undefined}>
            <Icon name="refresh" size={16} />
          </span>
        </button>
      </div>
    </header>
  );
}
