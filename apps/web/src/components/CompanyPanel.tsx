import type { FindResult } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { useState } from "preact/hooks";
import { companyOfBoard, hasCompany } from "../company-list.js";
import type { Messages } from "../i18n/en.js";

interface CompanyPanelProps {
  companies: readonly CompanyEntry[];
  /** Board system ids to their display names. */
  systems: ReadonlyMap<string, string>;
  messages: Messages;
  /** A message about the last import, export or save; undefined when there is none. */
  notice?: { kind: "info" | "problem"; text: string } | undefined;
  /** Looks for boards by company name, slug or board URL; rejects for a query that cannot be searched. */
  find?: ((query: string) => Promise<FindResult>) | undefined;
  onAdd: (company: CompanyEntry) => void;
  onRemove: (company: CompanyEntry) => void;
  onExport: () => void;
  onImport: (text: string) => void;
  /** Called when a chosen file cannot be read. */
  onImportUnreadable: () => void;
}

type Search = { name: "idle" } | { name: "searching" } | { name: "done"; query: string; result: FindResult } | { name: "failed"; message: string };

function displayName({ name, slug }: CompanyEntry): string {
  return name ?? slug;
}

/** The company list (inside the settings dialog, which names the section) with a form to find companies and add them, and the buttons to import and export the list. */
export function CompanyPanel({ companies, systems, messages, notice, find, onAdd, onRemove, onExport, onImport, onImportUnreadable }: CompanyPanelProps) {
  const text = messages.companies;
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>({ name: "idle" });
  const runSearch = (event: Event) => {
    event.preventDefault();
    const typed = query.trim();
    if (typed === "" || !find) return;
    setSearch({ name: "searching" });
    find(typed).then(
      (result) => setSearch({ name: "done", query: typed, result }),
      (error: unknown) => setSearch({ name: "failed", message: error instanceof Error ? error.message : String(error) }),
    );
  };
  const readFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) file.text().then(onImport, onImportUnreadable);
  };
  const bySystem = [...new Set(companies.map(({ system }) => system))]
    .sort((a, b) => (systems.get(a) ?? a).localeCompare(systems.get(b) ?? b))
    .map((id) => ({ id, label: systems.get(id) ?? id, entries: companies.filter(({ system }) => system === id) }));
  return (
    <section class="companies" aria-label={text.title}>
      <p>{text.count(companies.length)}</p>
      {notice && (
        <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
          {notice.text}
        </p>
      )}
      {companies.length === 0 && <p class="empty">{text.empty}</p>}
      {bySystem.map(({ id, label, entries }) => (
        <div key={id}>
          <h3>{label}</h3>
          <ul class="company-list">
            {entries.map((entry) => (
              <li key={entry.slug}>
                <span>{displayName(entry)}</span>
                <code>{entry.slug}</code>
                <button type="button" class="plain" aria-label={text.remove(`${displayName(entry)} (${label})`)} onClick={() => onRemove(entry)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div class="company-files">
        <button type="button" onClick={onExport} disabled={companies.length === 0}>
          {text.export}
        </button>
        <label class="file-button">
          {text.import}
          <input type="file" accept="application/json,.json" onChange={readFile} />
        </label>
        <small>{text.importHint}</small>
      </div>
      {find && (
        <form class="company-find" onSubmit={runSearch}>
          <label>
            {text.find}
            <input type="search" value={query} placeholder={text.findHint} onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)} />
          </label>
          <button type="submit" disabled={search.name === "searching" || query.trim() === ""}>
            {text.findButton}
          </button>
        </form>
      )}
      {search.name === "searching" && <p role="status">{text.searching}</p>}
      {search.name === "failed" && <p class="problem" role="alert">{text.findFailed(search.message)}</p>}
      {search.name === "done" && (
        <div class="company-results" role="status">
          {search.result.boards.length === 0 && <p>{text.noBoards(search.query)}</p>}
          <ul class="company-list">
            {search.result.boards.map((board) => {
              const known = hasCompany(companies, board.system, board.slug);
              return (
                <li key={`${board.system}/${board.slug}`}>
                  <span>{board.name}</span>
                  <code>{board.slug}</code>
                  <span>{board.label}</span>
                  <span>{text.openJobs(board.jobs)}</span>
                  {known ? (
                    <span>{text.added}</span>
                  ) : (
                    <button type="button" aria-label={text.add(`${board.name} (${board.label})`)} onClick={() => onAdd(companyOfBoard(board))}>
                      +
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {search.result.failures.length > 0 && <p>{text.someFailed(search.result.failures.length)}</p>}
        </div>
      )}
    </section>
  );
}
