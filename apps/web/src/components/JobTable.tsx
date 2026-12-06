import type { Messages } from "../i18n/en.js";
import type { JobRow } from "../radar.js";

interface JobTableProps {
  rows: readonly JobRow[];
  messages: Messages;
}

/** The jobs, one row each, with a link to the original posting. */
export function JobTable({ rows, messages }: JobTableProps) {
  if (rows.length === 0) return <p class="empty">{messages.noJobs}</p>;
  const { columns } = messages;
  return (
    <div class="table-scroll">
      <table class="jobs">
        <thead>
          <tr>
            <th scope="col">{columns.company}</th>
            <th scope="col">{columns.title}</th>
            <th scope="col">{columns.locations}</th>
            <th scope="col">{columns.workModel}</th>
            <th scope="col">{columns.posted}</th>
            <th scope="col">{columns.source}</th>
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
              <td class="date">{row.postedOn}</td>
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
