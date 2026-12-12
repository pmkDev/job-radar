import { isDay, JobRadarError, WORK_MODELS } from "@job-radar/core";
import { isWebUrl, type JobRow } from "./radar.js";

/** How a user marked a posting. A posting carries at most one mark. */
export type MarkKind = "interesting" | "applied" | "hidden";

/** One marked posting, with the copy of the posting the user saw, so that it stays visible when its source stops advertising it. */
export interface Mark {
  /** The id of the posting. */
  id: string;
  kind: MarkKind;
  /** `YYYY-MM-DD`; only on an applied posting. */
  appliedOn?: string;
  /** The posting as it was last advertised. */
  posting: JobRow;
}

/** Every mark. Plain JSON, versioned, so that it can be stored and exported later. */
export interface Marks {
  version: 1;
  marks: Mark[];
}

export const NO_MARKS: Marks = { version: 1, marks: [] };

/** The mark on the posting `id`, if any. */
export function markOf(marks: Marks, id: string): Mark | undefined {
  return marks.marks.find((mark) => mark.id === id);
}

/** `marks` with `posting` marked as `kind`, replacing an earlier mark. An applied posting gets `day` as its date. */
export function markPosting(marks: Marks, posting: JobRow, kind: MarkKind, day: string): Marks {
  const mark: Mark = { id: posting.id, kind, ...(kind === "applied" ? { appliedOn: day } : {}), posting };
  return { ...marks, marks: [...marks.marks.filter(({ id }) => id !== posting.id), mark] };
}

/** `marks` without the mark on the posting `id`; the same object when there is none. */
export function unmarkPosting(marks: Marks, id: string): Marks {
  return markOf(marks, id) ? { ...marks, marks: marks.marks.filter((mark) => mark.id !== id) } : marks;
}

/** One change of the marks. */
export type MarkChange =
  | { type: "mark"; posting: JobRow; kind: MarkKind; day: string }
  | { type: "unmark"; id: string }
  | { type: "appliedOn"; id: string; appliedOn: string };

/**
 * `marks` after `change`. The one place that decides what a mark does to the marks, among them what happens when a
 * posting becomes applied (it gets its day) or its application date changes. A change means the same on any marks it
 * is applied to, so that it can be replayed on the stored ones.
 */
export function changeMark(marks: Marks, change: MarkChange): Marks {
  switch (change.type) {
    case "mark":
      return markPosting(marks, change.posting, change.kind, change.day);
    case "unmark":
      return unmarkPosting(marks, change.id);
    case "appliedOn":
      return setAppliedOn(marks, change.id, change.appliedOn);
  }
}

/** `marks` with another application date on the applied posting `id`; the same object for any other posting or a date that is no `YYYY-MM-DD` day. */
export function setAppliedOn(marks: Marks, id: string, appliedOn: string): Marks {
  const current = markOf(marks, id);
  if (current?.kind !== "applied" || !isDay(appliedOn)) return marks;
  return { ...marks, marks: marks.marks.map((mark) => (mark.id === id ? { ...mark, appliedOn } : mark)) };
}

/** Whether two rows hold the same values, whatever the order of their fields. */
function sameRow(a: JobRow, b: JobRow): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof JobRow)[]);
  return [...keys].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

/** `marks` with the kept copy of every marked posting that `rows` advertises replaced by the advertised one; the same object when nothing changed. */
export function refreshPostings(marks: Marks, rows: readonly JobRow[]): Marks {
  const advertised = new Map(rows.map((row) => [row.id, row]));
  let changed = false;
  const refreshed = marks.marks.map((mark) => {
    const row = advertised.get(mark.id);
    if (!row || sameRow(row, mark.posting)) return mark;
    changed = true;
    return { ...mark, posting: row };
  });
  return changed ? { ...marks, marks: refreshed } : marks;
}

/** The marks as the text to store. */
export function serializeMarks(marks: Marks): string {
  return JSON.stringify(marks);
}

const MARK_KINDS: readonly MarkKind[] = ["interesting", "applied", "hidden"];

function unreadable(reason: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Stored marks cannot be read: ${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** An optional text field of `value`: absent or text. */
function optionalText(value: Record<string, unknown>, key: string): Record<string, string> {
  const field = value[key];
  if (field === undefined) return {};
  if (!isText(field)) throw unreadable(`${key} is not text`);
  return { [key]: field };
}

function postingFrom(value: unknown): JobRow {
  if (!isRecord(value)) throw unreadable("a posting is missing");
  const { id, company, title, locations, workModel, remote, sourceId, source, url } = value;
  if (!isText(id) || !isText(company) || !isText(title) || !isText(sourceId) || !isText(source)) throw unreadable("a posting lacks its texts");
  if (!Array.isArray(locations) || !locations.every(isText)) throw unreadable("the locations of a posting are no list of texts");
  const model = WORK_MODELS.find((candidate) => candidate === workModel);
  if (model === undefined || typeof remote !== "boolean") throw unreadable("a posting has no valid work model");
  return {
    id,
    company,
    title,
    locations,
    workModel: model,
    remote,
    sourceId,
    source,
    ...optionalText(value, "department"),
    ...optionalText(value, "team"),
    ...optionalText(value, "employmentType"),
    ...optionalText(value, "postedOn"),
    ...optionalText(value, "compensation"),
    ...(isText(url) && isWebUrl(url) ? { url } : {}),
  };
}

function markFrom(value: unknown): Mark {
  if (!isRecord(value)) throw unreadable("a mark is no object");
  const kind = MARK_KINDS.find((candidate) => candidate === value["kind"]);
  if (kind === undefined) throw unreadable("a mark has an unknown kind");
  const posting = postingFrom(value["posting"]);
  if (value["id"] !== posting.id) throw unreadable("a mark does not belong to its posting");
  if (kind !== "applied") return { id: posting.id, kind, posting };
  if (!isDay(value["appliedOn"])) throw unreadable("an applied posting has no valid date");
  return { id: posting.id, kind, appliedOn: value["appliedOn"], posting };
}

/**
 * The marks in stored `text`. Anything unreadable, an unknown version included, throws a `JobRadarError`
 * (`INVALID_CONFIG`) instead of yielding fewer marks, so that a newer or damaged store is not overwritten.
 */
export function parseMarks(text: string): Marks {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", "Stored marks cannot be read: not valid JSON", { cause: error });
  }
  if (!isRecord(parsed) || parsed["version"] !== 1) throw unreadable("unknown version");
  const list = parsed["marks"];
  if (!Array.isArray(list)) throw unreadable("no list of marks");
  const marks = list.map(markFrom);
  if (new Set(marks.map(({ id }) => id)).size !== marks.length) throw unreadable("a posting is marked twice");
  return { version: 1, marks };
}
