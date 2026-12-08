import type { Messages } from "../i18n/en.js";
import type { SortKey, SortState } from "../job-sort.js";
import type { Posting } from "../mark-views.js";
import { isDay, type MarkKind } from "../marks.js";
import { Icon, type IconName } from "./Icon.js";

/** What the mark column does; a table without it only lists the postings. */
export interface MarkActions {
  /** Marks the posting, or removes the mark when it already has this one. */
  onToggle: (posting: Posting, kind: MarkKind) => void;
  /** Sets the application date of an applied posting. */
  onAppliedOn: (id: string, date: string) => void;
}

interface JobTableProps {
  postings: readonly Posting[];
  sort: SortState;
  messages: Messages;
  onSort: (key: SortKey) => void;
  marking?: MarkActions | undefined;
}

/** The sortable columns in table order; the link and mark columns have nothing to sort by. */
const SORTABLE: readonly SortKey[] = ["company", "title", "locations", "workModel", "compensation", "posted", "source"];

const MARK_KINDS: readonly MarkKind[] = ["interesting", "applied", "hidden"];

const MARK_ICONS: Record<MarkKind, IconName> = { interesting: "star", applied: "check", hidden: "hide" };

/** The postings, one row each, with a link to the original posting and the marks as icon buttons; a click on a column header sorts by it. */
export function JobTable({ postings, sort, messages, onSort, marking }: JobTableProps) {
  const { columns } = messages;
  return (
    <div class="table-scroll" role="region" aria-label={messages.tableLabel} tabIndex={0}>
      <table class="jobs">
        <thead>
          <tr>
            {SORTABLE.map((key) => (
              <th scope="col" key={key} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}>
                <button type="button" class="sort" onClick={() => onSort(key)}>
                  {columns[key]}
                  <span aria-hidden="true">{sort.key === key ? (sort.direction === "asc" ? "↑" : "↓") : ""}</span>
                </button>
              </th>
            ))}
            <th scope="col">{columns.link}</th>
            {marking && <th scope="col">{columns.mark}</th>}
          </tr>
        </thead>
        <tbody>
          {postings.map((posting) => {
            const { row, mark, status } = posting;
            return (
              <tr key={row.id} class={status === "gone" ? "gone" : undefined} data-mark={mark?.kind}>
                <td>{row.company}</td>
                <td class="title">
                  <span class="name">{row.title}</span>
                  {row.sourceUrl !== undefined && (
                    <span class="via">
                      {messages.via}{" "}
                      <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" title={messages.openSource(row.source)}>
                        {row.source}
                      </a>
                    </span>
                  )}
                </td>
                <td>{row.locations.join(", ")}</td>
                <td>{messages.workModels[row.workModel]}</td>
                <td>{row.compensation}</td>
                <td class="date">{row.postedOn === undefined ? <span class="no-date">{messages.noDate}</span> : messages.day(row.postedOn)}</td>
                <td>
                  {row.sourceUrl === undefined ? (
                    row.source
                  ) : (
                    <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" title={messages.openSource(row.source)}>
                      {row.source}
                    </a>
                  )}
                </td>
                <td>
                  {row.url !== undefined && (
                    <a href={row.url} target="_blank" rel="noopener noreferrer">
                      {messages.openPosting}
                    </a>
                  )}
                </td>
                {marking && (
                  <td class="marks">
                    {status === "gone" && <span class="note">{messages.marks.gone}</span>}
                    <span class="mark-buttons">
                      {MARK_KINDS.map((kind) => (
                        <button
                          type="button"
                          class="mark"
                          data-kind={kind}
                          key={kind}
                          aria-pressed={mark?.kind === kind}
                          aria-label={messages.marks.actionOn(kind, row)}
                          title={messages.marks.actions[kind]}
                          onClick={() => marking.onToggle(posting, kind)}
                        >
                          <Icon name={MARK_ICONS[kind]} size={16} />
                        </button>
                      ))}
                    </span>
                    {mark?.kind === "applied" && mark.appliedOn !== undefined && (
                      <label class="applied-on">
                        {messages.marks.appliedOn}
                        <input
                          type="date"
                          value={mark.appliedOn}
                          onChange={(event) => {
                            const { value } = event.currentTarget;
                            // A cleared field or a typed year with too many digits is no day: the stored date comes back.
                            if (isDay(value)) marking.onAppliedOn(row.id, value);
                            else event.currentTarget.value = mark.appliedOn ?? "";
                          }}
                        />
                      </label>
                    )}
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
