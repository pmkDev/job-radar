import { useEffect, useId, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { suggestCompanies } from "../job-filters.js";
import type { JobRow } from "../radar.js";
import { BoardSearchStatus, type BoardSearchControls } from "./BoardSearchStatus.js";

/** How long the user must stop typing before an unknown company is searched for on the job boards. */
const SEARCH_PAUSE_MS = 700;
/** The shortest name that is searched for on the job boards. */
const MIN_SEARCH_LENGTH = 2;

interface CompanyFieldProps {
  /** The company filter; empty for none. */
  company: string;
  /** The loaded jobs the suggestions come from: all of them, whatever list and filters are set. */
  rows: readonly JobRow[];
  messages: Messages;
  /** The search of the job boards; without it (the snapshot view) the field only knows the loaded jobs. */
  boards?: BoardSearchControls | undefined;
  onChange: (company: string) => void;
}

/**
 * The company search of the filter card: as the user types it suggests the companies of the loaded jobs with
 * their job counts. A click or Enter on a suggestion sets the filter; emptying the field removes it.
 */
export function CompanyField({ company, rows, messages, boards, onChange }: CompanyFieldProps) {
  const text = messages.filters;
  const listId = useId();
  // What the user is typing; undefined while they are not, when the field shows the chosen company.
  const [typed, setTyped] = useState<string | undefined>();
  const [active, setActive] = useState(0);
  const query = typed ?? "";
  const suggestions = suggestCompanies(rows, query);
  const searching = typed !== undefined && query.trim() !== "";
  // With suggestions the user starts the board search through the last entry of the list; without, it starts by itself.
  const entry = boards !== undefined && searching && suggestions.length > 0 && query.trim().length >= MIN_SEARCH_LENGTH;
  const optionCount = suggestions.length + (entry ? 1 : 0);
  const current = Math.min(active, Math.max(0, optionCount - 1));
  const searchPause = boards !== undefined && searching && suggestions.length === 0 && query.trim().length >= MIN_SEARCH_LENGTH;
  const trimmed = query.trim();
  const onSearch = boards?.onSearch;
  const onCancel = boards?.onCancel;
  // The pause before an unknown name is searched for. Leaving the field (blur or Esc) clears the timer and the search
  // does not start: the user has stopped typing, not asked for a search. The "Search the job boards" entry and Enter do.
  useEffect(() => {
    if (typed === undefined || !searchPause || !onSearch) return;
    const timer = setTimeout(() => onSearch(trimmed), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, searchPause]);
  // A filter set from outside (a board search that found the company, Reset, a removed chip) replaces what the user typed.
  useEffect(() => setTyped(undefined), [company]);
  const optionId = (index: number) => `${listId}-${index}`;
  const choose = (name: string) => {
    onCancel?.();
    setTyped(undefined);
    setActive(0);
    onChange(name);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (optionCount === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + optionCount) % optionCount);
    } else if (event.key === "Enter") {
      // The field is not a form: Enter picks the highlighted suggestion, the first one before any arrow key.
      event.preventDefault();
      const picked = suggestions[current];
      if (searching && picked) choose(picked.name);
      else if (searching && entry) onSearch?.(trimmed);
    } else if (event.key === "Escape" && typed !== undefined) {
      // Esc first closes the suggestions; only then does it close the filter card.
      event.stopPropagation();
      setTyped(undefined);
    }
  };
  return (
    <div class="field company-field">
      <label>
        {text.company}
        <input
          type="text"
          role="combobox"
          autocomplete="off"
          placeholder={text.companyPlaceholder}
          aria-expanded={searching && optionCount > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={searching && optionCount > 0 ? optionId(current) : undefined}
          value={typed ?? company}
          onInput={(event) => {
            const value = event.currentTarget.value;
            setTyped(value);
            setActive(0);
            // A newer query replaces the older result.
            onCancel?.();
            // An emptied field means no company filter, as in any search field.
            if (value.trim() === "" && company !== "") onChange("");
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setTyped(undefined)}
        />
      </label>
      <ul id={listId} class="suggestions" role="listbox" aria-label={text.companySuggestions} hidden={!searching || suggestions.length === 0}>
        {searching &&
          suggestions.map(({ name, jobs }, index) => (
            <li
              id={optionId(index)}
              key={name}
              role="option"
              aria-selected={index === current}
              aria-label={text.companySuggestion(name, messages.jobCount(jobs))}
              // The mouse goes down before the input loses focus; keeping the focus lets the click land.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(name)}
            >
              <span class="name">{name}</span>
              <span class="count">{jobs}</span>
            </li>
          ))}
        {entry && (
          <li
            id={optionId(suggestions.length)}
            class="search-boards"
            role="option"
            aria-selected={current === suggestions.length}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSearch?.(trimmed)}
          >
            {text.searchBoards}
          </li>
        )}
      </ul>
      {boards && boards.state.name !== "idle" ? (
        <BoardSearchStatus controls={boards} messages={messages} suggested={suggestions.length > 0} />
      ) : (
        searching &&
        suggestions.length === 0 && (
          <small class="hint" role="status">
            {text.noCompany(query.trim())}
          </small>
        )
      )}
    </div>
  );
}
