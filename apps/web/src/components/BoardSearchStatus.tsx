import type { FoundBoard } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { BoardSearch } from "./use-company-search.js";

/** What the company field needs to search the job boards. */
export interface BoardSearchControls {
  state: BoardSearch;
  /** How many jobs of the found company are loaded; "loading" while they still load, undefined when that is not known. */
  jobsInList: number | "loading" | undefined;
  /** Whether a region is chosen, which is why a found company's jobs may all be missing. */
  regionChosen: boolean;
  /** Whether this board system and slug is on the company list. */
  listed: (board: FoundBoard) => boolean;
  onSearch: (query: string) => void;
  onCancel: () => void;
  onUndo: () => void;
  onAddOther: (board: FoundBoard) => void;
}

interface BoardSearchStatusProps {
  controls: BoardSearchControls;
  messages: Messages;
  /** Whether the loaded jobs have suggestions for what is typed; then "searching" does not say that no loaded job matches. */
  suggested: boolean;
}

/** What the board search says: that it runs, what it found and added (with Undo and the other boards), that it found nothing, or that it failed. Nothing while idle. */
export function BoardSearchStatus({ controls, messages, suggested }: BoardSearchStatusProps) {
  const text = messages.filters;
  const { state } = controls;
  switch (state.name) {
    case "idle":
      return null;
    case "searching":
      return (
        <small class="hint" role="status">
          {suggested ? messages.companies.searching : text.searchingBoards(state.query)}
        </small>
      );
    case "none":
      return (
        <small class="hint" role="status">
          {text.boardsNone(state.query)}
          {state.unchecked > 0 && ` ${messages.companies.someFailed(state.unchecked)}`}
        </small>
      );
    case "failed":
      return (
        <small class="hint problem" role="alert">
          {text.boardsFailed(state.message)}
        </small>
      );
    case "found": {
      const { board, others, addedNow, added } = state;
      const { jobsInList } = controls;
      return (
        <div class="board-found" role="status">
          <p>
            {text.boardFound(board.name, board.label, messages.companies.openJobs(board.jobs))} {addedNow ? text.boardAdded : text.boardListed}{" "}
            {jobsInList === "loading"
              ? text.boardLoading
              : jobsInList === undefined
                ? ""
                : jobsInList > 0
                  ? text.boardJobsInList(jobsInList)
                  : controls.regionChosen
                    ? text.boardOutsideRegion
                    : text.boardNoneInList}
          </p>
          {added.length > 0 && (
            <button type="button" class="plain" onClick={controls.onUndo}>
              {text.boardUndo}
            </button>
          )}
          {others.length > 0 && (
            <div class="also-found">
              <span>{text.alsoFound}</span>
              <ul>
                {others.map((other) => (
                  <li key={`${other.system}/${other.slug}`}>
                    <span>
                      {other.name} ({other.label}, {messages.companies.openJobs(other.jobs)})
                    </span>
                    {controls.listed(other) ? (
                      <span>{messages.companies.added}</span>
                    ) : (
                      <button type="button" aria-label={messages.companies.add(`${other.name} (${other.label})`)} onClick={() => controls.onAddOther(other)}>
                        +
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      );
    }
  }
}
