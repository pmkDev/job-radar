/* PROTOTYPE (throwaway): search-as-you-type for a company; unknown companies are looked for on the job boards. */
import type { FoundBoard } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { companyOfBoard } from "../company-list.js";
import { CompanyAvatar, foldName, Icon, sameCompany, type LayoutProps } from "./parts.js";

type Remote =
  | { name: "idle" }
  | { name: "searching"; query: string }
  | { name: "found"; query: string; board: FoundBoard; added: boolean }
  | { name: "none"; query: string; failures: number }
  | { name: "failed"; query: string; message: string };

/** How long typing must pause before the boards are asked. */
const DEBOUNCE_MS = 700;

export function CompanySearch({ p, onChosen }: { p: LayoutProps; onChosen?: () => void }) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Remote>({ name: "idle" });
  const asked = useRef(0);
  const typed = query.trim();
  const folded = foldName(typed);
  const matches = typed.length === 0 ? [] : p.companyNames.filter(({ name }) => foldName(name).includes(folded)).slice(0, 8);

  const choose = (name: string) => {
    p.setCompanyFilter(name);
    setQuery("");
    setRemote({ name: "idle" });
    onChosen?.();
  };

  const searchBoards = (text: string) => {
    if (!p.findBoards) return;
    const request = ++asked.current;
    setRemote({ name: "searching", query: text });
    p.findBoards(text).then(
      (result) => {
        if (request !== asked.current) return;
        const board = result.boards[0];
        if (!board) return setRemote({ name: "none", query: text, failures: result.failures.length });
        const listed = p.companyEntries.some(({ system, slug }) => system === board.system && slug === board.slug);
        if (!listed) p.addCompany(companyOfBoard(board));
        p.setCompanyFilter(board.name);
        setRemote({ name: "found", query: text, board, added: !listed });
      },
      (error: unknown) => request === asked.current && setRemote({ name: "failed", query: text, message: error instanceof Error ? error.message : String(error) }),
    );
  };

  // A name the loaded jobs do not know is looked for on the boards once typing pauses.
  useEffect(() => {
    if (typed.length < 2 || matches.length > 0 || !p.findBoards) {
      asked.current++;
      if (remote.name === "searching") setRemote({ name: "idle" });
      return;
    }
    const timer = setTimeout(() => searchBoards(typed), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, matches.length]);

  const loadedJobs = (name: string) => p.companyNames.filter((entry) => sameCompany(entry.name, name)).reduce((sum, { count }) => sum + count, 0);

  return (
    <div class="pS">
      <label class="pS-field">
        <Icon name="building" size={16} />
        <input
          type="search"
          placeholder="Firma suchen …"
          aria-label="Firma"
          value={query}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const first = matches[0];
            if (first) choose(first.name);
            else if (typed.length >= 2) searchBoards(typed);
          }}
        />
        {remote.name === "searching" && <span class="p-spin pS-spin">◌</span>}
      </label>

      {matches.length > 0 && (
        <ul class="pS-list" role="listbox">
          {matches.map(({ name, count }) => (
            <li key={name}>
              <button type="button" role="option" aria-selected={p.companyFilter === name} onClick={() => choose(name)}>
                <CompanyAvatar name={name} size={24} />
                <span>{name}</span>
                <span class="p-count">{count} Jobs</span>
              </button>
            </li>
          ))}
          {p.findBoards && (
            <li>
              <button type="button" class="pS-more" onClick={() => searchBoards(typed)}>
                <Icon name="search" size={14} /> „{typed}“ in den Job-Boards suchen
              </button>
            </li>
          )}
        </ul>
      )}

      {remote.name === "searching" && (
        <p class="pS-status" data-kind="busy" role="status">
          <span class="pS-pulse" />
          Keine geladenen Jobs von „{remote.query}“. Suche Stellenanzeigen in den Job-Boards …
        </p>
      )}
      {remote.name === "found" && (
        <p class="pS-status" data-kind="ok" role="status">
          <Icon name="check" size={16} />
          <span>
            <b>{remote.board.name}</b> bei {remote.board.label} gefunden ({remote.board.jobs} offene Stellen).{" "}
            {remote.added ? "Zur Firmenliste hinzugefügt. " : ""}
            {p.phase.name === "loading"
              ? "Jobs werden geladen …"
              : loadedJobs(remote.board.name) > 0
                ? `${loadedJobs(remote.board.name)} Jobs in der Liste.`
                : "Geladen, aber keiner der Jobs passt zur gewählten Region."}
          </span>
        </p>
      )}
      {remote.name === "none" && (
        <p class="pS-status" data-kind="none" role="status">
          Keine Stellenanzeigen von „{remote.query}“ gefunden{remote.failures > 0 ? ` (${remote.failures} Boards nicht erreichbar)` : ""}. Versuch den Namen aus der Karriere-URL.
        </p>
      )}
      {remote.name === "failed" && (
        <p class="pS-status" data-kind="none" role="alert">
          Die Suche ist fehlgeschlagen: {remote.message}
        </p>
      )}
      {!p.findBoards && typed.length >= 2 && matches.length === 0 && <p class="pS-status">Keine geladenen Jobs von „{typed}“.</p>}
    </div>
  );
}
