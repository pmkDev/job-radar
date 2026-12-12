import { useEffect, useState } from "preact/hooks";

/** The search parameter of the address that holds the page: `applications` for the application log. */
export const PAGE_PARAM = "page";
/** The search parameter that holds the id of the open application. */
export const APPLICATION_PARAM = "application";
const LOG_PAGE = "applications";

/** Marks the history entries the log pushed, so that going back from an application can use the browser's history. */
interface LogEntry {
  applicationLog: "list" | "detail";
}

/** What the address says about the log: not open, the list, or one application. */
export type LogLocation = { open: false } | { open: true; applicationId: string | undefined };

function locationInAddress(): LogLocation {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get(PAGE_PARAM) !== LOG_PAGE) return { open: false };
    const id = params.get(APPLICATION_PARAM);
    return { open: true, applicationId: id === null || id === "" ? undefined : id };
  } catch {
    return { open: false };
  }
}

function entryOf(state: unknown): LogEntry["applicationLog"] | undefined {
  if (typeof state !== "object" || state === null || !("applicationLog" in state)) return undefined;
  return state.applicationLog === "list" || state.applicationLog === "detail" ? state.applicationLog : undefined;
}

/** Puts the log location into the address; a page that may not change its address (a sandboxed frame) keeps working without it. */
function writeAddress(mode: "push" | "replace", where: LogLocation, state: unknown): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete(PAGE_PARAM);
    url.searchParams.delete(APPLICATION_PARAM);
    url.searchParams.delete("job");
    if (where.open) {
      url.searchParams.set(PAGE_PARAM, LOG_PAGE);
      if (where.applicationId !== undefined) url.searchParams.set(APPLICATION_PARAM, where.applicationId);
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (mode === "push") window.history.pushState(state, "", target);
    else window.history.replaceState(state, "", target);
  } catch {
    // The address stays as it is; the page still opens and closes.
  }
}

export interface ApplicationLogRoute {
  location: LogLocation;
  /** Opens the list of applications. */
  open: () => void;
  /** Opens one application from the list. */
  openApplication: (id: string) => void;
  /** Returns from an application to the list. */
  backToList: () => void;
  /** Leaves the log for the radar. */
  close: () => void;
}

/**
 * Where the application log is, kept in the address (`?page=applications&application=<id>`) and the browser's history:
 * a reload opens the same page again and the back button steps out.
 */
export function useApplicationLogRoute(): ApplicationLogRoute {
  const [location, setLocation] = useState<LogLocation>(locationInAddress);
  useEffect(() => {
    const follow = () => setLocation(locationInAddress());
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);
  const go = (mode: "push" | "replace", where: LogLocation, state: LogEntry | null) => {
    writeAddress(mode, where, state);
    setLocation(where);
  };
  return {
    location,
    open: () => go("push", { open: true, applicationId: undefined }, { applicationLog: "list" }),
    openApplication: (id) => go("push", { open: true, applicationId: id }, { applicationLog: "detail" }),
    backToList: () => {
      if (entryOf(window.history.state) === "detail") {
        try {
          // The popstate event brings the list back; the state follows it.
          window.history.back();
          setLocation({ open: true, applicationId: undefined });
          return;
        } catch {
          // Falls through to replacing the entry.
        }
      }
      go("replace", { open: true, applicationId: undefined }, { applicationLog: "list" });
    },
    close: () => go("push", { open: false }, null),
  };
}
