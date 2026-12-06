import type { Messages } from "../i18n/en.js";
import type { SortKey, SortState } from "../job-sort.js";
import type { JobRow } from "../radar.js";

interface JobTableProps {
  rows: readonly JobRow[];
  sort: SortState;
  messages: Messages;
  onSort: (key: SortKey) => void;
}

/** The sortable columns in table order; the link column has nothing to sort by. */
const SORTABLE: readonly SortKey[] = ["company", "title", "locations", "workModel", "compensation", "posted", "source"];

/** The jobs, one row each, with a link to the original posting; a click on a column header sorts by it. */
export function JobTable({ rows, sort, messages, onSort }: JobTableProps) {
  const { columns } = messages;
  return (
    <div class="table-scroll">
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
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.company}</td>
              <td class="title">{row.title}</td>
              <td>{row.locations.join(", ")}</td>
              <td>{messages.workModels[row.workModel]}</td>
              <td>{row.compensation}</td>
              <td class="date">{row.postedOn ?? <span class="no-date">{messages.noDate}</span>}</td>
              <td>{row.source}</td>
              <td>
                {row.url !== undefined && (
                  <a href={row.url} target="_blank" rel="noopener noreferrer">
                    {messages.openPosting}
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
