import { applicationFor, type Application } from "./applications.js";
import { isDay } from "./day.js";

/** The source id of an application added by hand: it came from no source. */
export const BACKFILL_SOURCE_ID = "backfill";

/** What the backfill form holds, as the user typed it. */
export interface BackfillInput {
  company: string;
  title: string;
  /** Empty when the user gave none. */
  url: string;
  /** `YYYY-MM-DD`; empty when the user gave none. */
  appliedOn: string;
  /** The pasted posting text; empty when there is none. */
  text: string;
}

/** Why a field of the form is refused: left empty, a day that does not exist, or a link that is not http or https. */
export interface BackfillProblems {
  company?: "required";
  title?: "required";
  url?: "not-web-url";
  appliedOn?: "required" | "invalid-day";
}

export type BackfillResult = { ok: true; application: Application } | { ok: false; problems: BackfillProblems };

function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The application for an application the user sent before using job-radar: its snapshot is made from the form and has
 * no source, and its text is the pasted one, or missing when nothing (or only whitespace) was pasted. Company, title
 * and a real day are required; a link must be http or https. Every problem is reported at once, and nothing is made
 * when there is one. `id` names the application and must be new for every call: two applications for the same company
 * and title are separate applications.
 */
export function backfilledApplication(input: BackfillInput, id: string): BackfillResult {
  const company = input.company.trim();
  const title = input.title.trim();
  const url = input.url.trim();
  const appliedOn = input.appliedOn.trim();
  const problems: BackfillProblems = {};
  if (company === "") problems.company = "required";
  if (title === "") problems.title = "required";
  if (url !== "" && !isWebUrl(url)) problems.url = "not-web-url";
  if (appliedOn === "") problems.appliedOn = "required";
  else if (!isDay(appliedOn)) problems.appliedOn = "invalid-day";
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return {
    ok: true,
    application: applicationFor({
      snapshot: { id, sourceId: BACKFILL_SOURCE_ID, source: "", company, title, locations: [], workModel: "unknown", remote: false, ...(url === "" ? {} : { url }) },
      text: input.text.trim() === "" ? undefined : input.text,
      appliedOn,
    }),
  };
}

/** Whether the application was added by hand with the backfill form rather than made from a posting. */
export function isBackfilled(application: Application): boolean {
  return application.snapshot.sourceId === BACKFILL_SOURCE_ID;
}
