import { useEffect, useState } from "preact/hooks";

/** The search parameter of the address that holds the id of the open posting. */
export const DETAIL_PARAM = "job";

/** Marks a history entry that opening a posting pushed, so that closing can go back to the list instead of adding to the history. */
interface DetailEntry {
  detail: true;
}

function idInAddress(): string | undefined {
  try {
    const id = new URLSearchParams(window.location.search).get(DETAIL_PARAM);
    return id === null || id === "" ? undefined : id;
  } catch {
    return undefined;
  }
}

function isDetailEntry(state: unknown): state is DetailEntry {
  return typeof state === "object" && state !== null && "detail" in state && state.detail === true;
}

/** Puts `id` (none: the list) into the address as a new history entry or in place of the current one. A page that may not change its address (a sandboxed frame) keeps working without it. */
function writeAddress(mode: "push" | "replace", id: string | undefined, state: unknown): void {
  try {
    const url = new URL(window.location.href);
    if (id === undefined) url.searchParams.delete(DETAIL_PARAM);
    else url.searchParams.set(DETAIL_PARAM, id);
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (mode === "push") window.history.pushState(state, "", target);
    else window.history.replaceState(state, "", target);
  } catch {
    // The address stays as it is; the page still opens and closes.
  }
}

export interface DetailRoute {
  /** The id of the open posting; undefined while the list shows. */
  openId: string | undefined;
  /** Opens a posting from the list as a new history entry. */
  open: (id: string) => void;
  /** Moves to another posting in place of the current history entry, so that back still leads to the list. */
  step: (id: string) => void;
  /** Returns to the list: back in history when the page was opened from the list, else the list is pushed. */
  close: () => void;
  /** Leaves a posting that is gone without leaving a history entry for it. */
  drop: () => void;
}

/**
 * The open posting, kept in the address (`?job=<id>`) and the browser's history: a reload or a bookmark opens it again,
 * the back button closes it. The address and the state follow each other in both directions.
 */
export function useDetailRoute(): DetailRoute {
  const [openId, setOpenId] = useState(idInAddress);
  useEffect(() => {
    const follow = () => setOpenId(idInAddress());
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);
  return {
    openId,
    open: (id) => {
      writeAddress("push", id, { detail: true } satisfies DetailEntry);
      setOpenId(id);
    },
    step: (id) => {
      writeAddress("replace", id, window.history.state);
      setOpenId(id);
    },
    close: () => {
      if (isDetailEntry(window.history.state)) {
        try {
          window.history.back();
        } catch {
          writeAddress("push", undefined, null);
        }
      } else {
        writeAddress("push", undefined, null);
      }
      setOpenId(undefined);
    },
    drop: () => {
      writeAddress("replace", undefined, null);
      setOpenId(undefined);
    },
  };
}
