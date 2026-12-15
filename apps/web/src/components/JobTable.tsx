import type { ComponentChildren } from "preact";
import type { Messages } from "../i18n/en.js";
import type { SortKey, SortState } from "../job-sort.js";
import type { Posting } from "../mark-views.js";
import { useNarrowScreen } from "../narrow-screen.js";

interface JobTableProps {
  postings: readonly Posting[];
  sort: SortState;
  messages: Messages;
  onSort: (key: SortKey) => void;
  /** The controls of one posting (its marks, later its rating); without it the table has no controls column. */
  actions?: ((posting: Posting) => ComponentChildren) | undefined;
  /** Opens the posting's detail page; a click on a row does, except one on a link, a button or the date field in it. */
  onOpen: (posting: Posting) => void;
  /** Tick boxes for choosing postings (the batch explanation); without it the rows have none. */
  selection?: { selected: ReadonlySet<string>; onToggle: (id: string) => void; label: (posting: Posting) => string } | undefined;
  /** What the list shows of a posting's explained fit (the score per role variant); nothing for a posting without one. */
  fit?: ((posting: Posting) => ComponentChildren) | undefined;
}

/** The sortable columns in table order; the link and mark columns have nothing to sort by. */
const SORTABLE: readonly SortKey[] = ["company", "title", "locations", "workModel", "compensation", "posted", "source"];

/** What a click or key press inside a row leaves to: it does its own job and does not open the detail. */
const OWN_CLICK = "a, button, input, label, select, textarea";

/**
 * The postings, one row each, with a link to the original posting and the marks as icon buttons; a click on a column
 * header sorts by it, a click on a row (or Enter on it) opens the posting. On narrow screens the same table is laid out
 * as cards by styles.css: the column headers give way to one select of the columns with a button for the direction, and
 * every row is a card.
 */
export function JobTable({ postings, sort, messages, onSort, actions, onOpen, selection, fit }: JobTableProps) {
  const { columns } = messages;
  const narrow = useNarrowScreen();
  return (
    <div class="table-scroll" role="region" aria-label={messages.tableLabel} tabIndex={0}>
      {narrow && (
        <div class="sort-compact">
          <label>
            <span class="sr-only">{messages.sort.label}</span>
            <select value={sort.key} onChange={(event) => onSort(event.currentTarget.value as SortKey)}>
              {SORTABLE.map((key) => (
                <option key={key} value={key}>
                  {messages.sort.label}: {columns[key]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" class="sort-direction" aria-label={sort.direction === "asc" ? messages.sort.ascending : messages.sort.descending} onClick={() => onSort(sort.key)}>
            <span aria-hidden="true">{sort.direction === "asc" ? "↑" : "↓"}</span>
          </button>
        </div>
      )}
      <table class="jobs">
        {!narrow && <thead>
          <tr>
            {SORTABLE.map((key) => (
              <th scope="col" key={key} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}>
                <button type="button" class="sort" onClick={() => onSort(key)}>
                  {columns[key]}
                  <span aria-hidden="true">{sort.key === key ? (sort.direction === "asc" ? "↑" : "↓") : ""}</span>
                </button>
              </th>
            ))}
            <th scope="col" class="unsortable">
              {columns.link}
            </th>
            {actions && (
              <th scope="col" class="unsortable">
                {columns.mark}
              </th>
            )}
          </tr>
        </thead>}
        <tbody>
          {postings.map((posting) => {
            const { row, mark, status } = posting;
            return (
              <tr
                key={row.id}
                class={status === "gone" ? "gone" : undefined}
                data-mark={mark?.kind}
                data-posting={row.id}
                tabIndex={0}
                onClick={(event) => {
                  if (!(event.target as Element).closest(OWN_CLICK)) onOpen(posting);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.target === event.currentTarget) onOpen(posting);
                }}
              >
                <td class="company">{row.company}</td>
                <td class="title">
                  {selection && (
                    <input type="checkbox" class="batch-select" aria-label={selection.label(posting)} checked={selection.selected.has(row.id)} onChange={() => selection.onToggle(row.id)} />
                  )}
                  <span class="name">{row.title}</span>
                  {fit?.(posting)}
                  {row.sourceUrl !== undefined && (
                    <span class="via">
                      {messages.via}{" "}
                      <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" title={messages.openSource(row.source)}>
                        {row.source}
                      </a>
                    </span>
                  )}
                </td>
                <td class="locations">{row.locations.join(", ")}</td>
                <td class="work-model">{messages.workModels[row.workModel]}</td>
                <td class="salary">{row.compensation}</td>
                <td class="date">{row.postedOn === undefined ? <span class="no-date">{messages.noDate}</span> : messages.day(row.postedOn)}</td>
                <td class="source">
                  {row.sourceUrl === undefined ? (
                    row.source
                  ) : (
                    <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" title={messages.openSource(row.source)}>
                      {row.source}
                    </a>
                  )}
                </td>
                <td class="link">
                  {row.url !== undefined && (
                    <a href={row.url} target="_blank" rel="noopener noreferrer">
                      {messages.openPosting}
                    </a>
                  )}
                </td>
                {actions && (
                  <td class="marks">
                    {status === "gone" && <span class="note">{messages.marks.gone}</span>}
                    {actions(posting)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
