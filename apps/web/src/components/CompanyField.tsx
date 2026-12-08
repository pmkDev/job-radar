import { useId, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { suggestCompanies } from "../job-filters.js";
import type { JobRow } from "../radar.js";

interface CompanyFieldProps {
  /** The company filter; empty for none. */
  company: string;
  /** The loaded jobs the suggestions come from: all of them, whatever list and filters are set. */
  rows: readonly JobRow[];
  messages: Messages;
  onChange: (company: string) => void;
}

/**
 * The company search of the filter card: as the user types it suggests the companies of the loaded jobs with
 * their job counts. A click or Enter on a suggestion sets the filter; emptying the field removes it.
 */
export function CompanyField({ company, rows, messages, onChange }: CompanyFieldProps) {
  const text = messages.filters;
  const listId = useId();
  // What the user is typing; undefined while they are not, when the field shows the chosen company.
  const [typed, setTyped] = useState<string | undefined>();
  const [active, setActive] = useState(0);
  const query = typed ?? "";
  const suggestions = suggestCompanies(rows, query);
  const searching = typed !== undefined && query.trim() !== "";
  const current = Math.min(active, Math.max(0, suggestions.length - 1));
  const optionId = (index: number) => `${listId}-${index}`;
  const choose = (name: string) => {
    setTyped(undefined);
    setActive(0);
    onChange(name);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (suggestions.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter") {
      // The field is not a form: Enter picks the highlighted suggestion, the first one before any arrow key.
      event.preventDefault();
      const picked = suggestions[current];
      if (searching && picked) choose(picked.name);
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
          aria-expanded={searching && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={searching && suggestions.length > 0 ? optionId(current) : undefined}
          value={typed ?? company}
          onInput={(event) => {
            const value = event.currentTarget.value;
            setTyped(value);
            setActive(0);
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
      </ul>
      {searching && suggestions.length === 0 && (
        <small class="hint" role="status">
          {text.noCompany(query.trim())}
        </small>
      )}
    </div>
  );
}
