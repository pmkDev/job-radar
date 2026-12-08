import type { FindResult, FoundBoard } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { useCallback, useRef, useState } from "preact/hooks";
import { companyOfBoard } from "../company-list.js";
import type { RadarView } from "../radar.js";

/** The state of the board search of the company field. */
export type BoardSearch =
  | { name: "idle" }
  | { name: "searching"; query: string }
  | { name: "none"; query: string; unchecked: number }
  | { name: "failed"; message: string }
  | {
      name: "found";
      /** The board the filter is set to. */
      board: FoundBoard;
      /** The other boards the search found. */
      others: readonly FoundBoard[];
      /** The company list entries this search added, for Undo. */
      added: readonly CompanyEntry[];
      /** Whether `board` itself was added now; false when it was on the list already. */
      addedNow: boolean;
      /** Set while the jobs of an added company reload: the view that was on screen when it was added. */
      waitingFor?: { view: RadarView | undefined };
    };

/** What the search needs from the app; read when it runs, so the latest one counts. */
export interface BoardSearchDeps {
  /** Looks for boards by company name; undefined where no live query can run (the snapshot view). */
  find: ((query: string) => Promise<FindResult>) | undefined;
  /** Puts the board on the company list. Returns false when it is on the list already; throws when the board cannot be added. */
  addBoard: (board: FoundBoard) => boolean;
  /** Takes entries off the company list. */
  removeEntries: (entries: readonly CompanyEntry[]) => void;
  /** Sets the company filter; an empty name clears it. */
  setCompany: (name: string) => void;
  /** The radar view on screen now. */
  currentView: () => RadarView | undefined;
}

const IDLE: BoardSearch = { name: "idle" };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The search of the job boards for a company the loaded jobs do not know. A search that is overtaken by a newer one,
 * by `cancel` or by `undo` never changes the state. The best board (most jobs) is added to the company list and the
 * filter is set to it; the other boards are offered through `addOther`.
 */
export function useCompanySearch(deps: BoardSearchDeps) {
  const [state, setState] = useState<BoardSearch>(IDLE);
  const latestDeps = useRef(deps);
  latestDeps.current = deps;
  const latestState = useRef<BoardSearch>(IDLE);
  const requests = useRef(0);
  const update = useCallback((next: BoardSearch) => {
    latestState.current = next;
    setState(next);
  }, []);

  /** Adds `board` (unless listed) and sets the filter to it; `added` are the entries an earlier pick of this search added. */
  const select = useCallback(
    (board: FoundBoard, others: readonly FoundBoard[], added: readonly CompanyEntry[]) => {
      const { addBoard, setCompany, currentView } = latestDeps.current;
      const waitingFor = { view: currentView() };
      let addedNow: boolean;
      try {
        addedNow = addBoard(board);
      } catch (error) {
        update({ name: "failed", message: messageOf(error) });
        return;
      }
      setCompany(board.name);
      update({ name: "found", board, others, added: addedNow ? [...added, companyOfBoard(board)] : added, addedNow, ...(addedNow ? { waitingFor } : {}) });
    },
    [update],
  );

  const search = useCallback(
    (query: string) => {
      const { find } = latestDeps.current;
      if (!find) return;
      const request = ++requests.current;
      update({ name: "searching", query });
      find(query).then(
        ({ boards, failures }) => {
          if (request !== requests.current) return;
          const [best, ...others] = boards;
          if (best) select(best, others, []);
          else update({ name: "none", query, unchecked: failures.length });
        },
        (error: unknown) => {
          if (request === requests.current) update({ name: "failed", message: messageOf(error) });
        },
      );
    },
    [select, update],
  );

  /** Drops the state and ignores a search that is still running. */
  const cancel = useCallback(() => {
    requests.current += 1;
    if (latestState.current.name !== "idle") update(IDLE);
  }, [update]);

  /** Adds another found board and makes it the chosen one. */
  const addOther = useCallback(
    (board: FoundBoard) => {
      const current = latestState.current;
      if (current.name !== "found") return;
      select(
        board,
        [current.board, ...current.others].filter((other) => other !== board),
        current.added,
      );
    },
    [select],
  );

  /** Removes what the search added from the company list and clears the filter. */
  const undo = useCallback(() => {
    const current = latestState.current;
    if (current.name !== "found") return;
    const { removeEntries, setCompany } = latestDeps.current;
    removeEntries(current.added);
    setCompany("");
    requests.current += 1;
    update(IDLE);
  }, [update]);

  return { state, search, cancel, addOther, undo };
}
