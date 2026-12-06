import { inRegion } from "@job-radar/core";
import { markOf, type Mark, type Marks } from "./marks.js";
import type { JobRow, RadarView } from "./radar.js";

/** The lists the user switches between. */
export const MARK_VIEWS = ["open", "interesting", "applied", "hidden", "all"] as const;

export type MarkView = (typeof MARK_VIEWS)[number];

/**
 * Whether a source advertises a posting: `gone` when its source answered completely and the posting, which
 * lies in the region the jobs were loaded for, is not in the answer; `unconfirmed` when the source left
 * jobs out or failed, or the posting lies outside the region, so that nothing is known.
 */
export type PostingStatus = "advertised" | "gone" | "unconfirmed";

/** A posting in a view: the posting, how the user marked it and whether it is still advertised. */
export interface Posting {
  row: JobRow;
  mark?: Mark;
  status: PostingStatus;
}

/** Every posting the radar knows: the advertised ones, then the marked ones that are not advertised, from the copy kept with the mark. */
function allPostings(radar: RadarView, marks: Marks): Posting[] {
  const complete = new Set(radar.sources.filter((line) => line.complete).map(({ source }) => source));
  const isGone = ({ posting }: Mark) =>
    complete.has(posting.sourceId) && (radar.region === undefined || inRegion(posting, radar.region));
  const advertised = new Set(radar.rows.map(({ id }) => id));
  const live = radar.rows.map((row): Posting => {
    const mark = markOf(marks, row.id);
    return { row, ...(mark ? { mark } : {}), status: "advertised" };
  });
  const kept = marks.marks
    .filter(({ id }) => !advertised.has(id))
    .map((mark): Posting => ({ row: mark.posting, mark, status: isGone(mark) ? "gone" : "unconfirmed" }));
  return [...live, ...kept];
}

function isInView({ mark, status }: Posting, view: MarkView): boolean {
  switch (view) {
    case "open":
      return status !== "gone" && mark?.kind !== "applied" && mark?.kind !== "hidden";
    case "all":
      return true;
    default:
      return mark?.kind === view;
  }
}

/** The postings of `view`: advertised ones in the radar's order, then the marked ones that are not advertised. */
export function postingsInView(radar: RadarView, marks: Marks, view: MarkView): Posting[] {
  return allPostings(radar, marks).filter((posting) => isInView(posting, view));
}

/**
 * The postings whose rows `refine` keeps, in the order `refine` returns them, so that filters and sorting
 * written for rows apply to a view, and every posting keeps its mark and status.
 */
export function refinePostings(postings: readonly Posting[], refine: (rows: JobRow[]) => readonly JobRow[]): Posting[] {
  const byId = new Map(postings.map((posting) => [posting.row.id, posting]));
  return refine(postings.map(({ row }) => row)).flatMap(({ id }) => byId.get(id) ?? []);
}
