import { APPLICATION_EVENT_KINDS, parseApplication, type Application, type ApplicationEvent, type ApplicationEventKind } from "./applications.js";
import { daysBetween, isDay } from "./day.js";
import { JobRadarError } from "./errors.js";

/**
 * The kinds the user can add to the timeline: "applied" is the application itself and always the first event, and
 * "no-answer" is never entered but derived from the last event and the period (see `applicationDisplayStatus`).
 */
export const ADDABLE_EVENT_KINDS: readonly ApplicationEventKind[] = APPLICATION_EVENT_KINDS.filter((kind) => kind !== "applied" && kind !== "no-answer");

const invalid = (detail: string) => new JobRadarError("INVALID_APPLICATION", `Invalid application event: ${detail}`);

/** Events after "applied" by day; events on one day keep the order of the timeline, which is the order they were added in. */
function inOrder(first: ApplicationEvent, rest: readonly ApplicationEvent[]): ApplicationEvent[] {
  return [first, ...rest.map((event, index) => ({ event, index })).sort((a, b) => (a.event.on < b.event.on ? -1 : a.event.on > b.event.on ? 1 : a.index - b.index)).map(({ event }) => event)];
}

/** Checks an event the user wants in the timeline of `application`; throws `INVALID_APPLICATION` for a day that does not exist, one before the application, or the kind "applied". */
function checked(application: Application, event: ApplicationEvent): ApplicationEvent {
  if (event.kind === "applied") throw invalid('the first event "applied" is the application itself; it cannot be added again');
  if (event.kind === "no-answer") throw invalid('"no-answer" is derived from the last event and the period; it cannot be added');
  if (!isDay(event.on)) throw invalid("expected a day as YYYY-MM-DD");
  if (event.on < application.appliedOn) throw invalid(`the day ${event.on} is before the application on ${application.appliedOn}`);
  return { kind: event.kind, on: event.on, ...(event.excerpt === undefined ? {} : { excerpt: event.excerpt }) };
}

function withEvents(application: Application, first: ApplicationEvent, rest: readonly ApplicationEvent[]): Application {
  return parseApplication({ ...application, events: inOrder(first, rest) });
}

/**
 * The application with `event` added. The timeline stays ordered by day, events of one day in the order added; several
 * events of one kind (interviews) are fine. Throws `INVALID_APPLICATION` for an invalid day or kind.
 */
export function withEventAdded(application: Application, event: ApplicationEvent): Application {
  const [first, ...rest] = application.events;
  if (!first) throw invalid("the application has no first event");
  return withEvents(application, first, [...rest, checked(application, event)]);
}

/**
 * The application with the event at `index` of its timeline replaced (index 0 is "applied" and cannot be changed here:
 * its day is the day of the application). The replacement keeps the excerpt of the event it replaces unless it brings
 * its own. Throws `INVALID_APPLICATION` for an invalid replacement or index.
 */
export function withEventChanged(application: Application, index: number, event: ApplicationEvent): Application {
  const [first, ...rest] = application.events;
  if (!first || !Number.isInteger(index) || index < 1 || index >= application.events.length) throw invalid(`no event to change at ${index}`);
  return withEvents(application, first, rest.map((current, at) => (at === index - 1 ? checked(application, { ...event, ...(event.excerpt === undefined && current.excerpt !== undefined ? { excerpt: current.excerpt } : {}) }) : current)));
}

/** The application without the event at `index` (not 0, "applied"). Throws `INVALID_APPLICATION` when there is no such event. */
export function withEventRemoved(application: Application, index: number): Application {
  const [first, ...rest] = application.events;
  if (!first || !Number.isInteger(index) || index < 1 || index >= application.events.length) throw invalid(`no event to remove at ${index}`);
  return withEvents(application, first, rest.filter((_, at) => at !== index - 1));
}

/** The application with other notes (free text, empty for none). */
export function withNotes(application: Application, notes: string): Application {
  return parseApplication({ ...application, notes });
}

/** Where an application stands: its latest event, which is "applied" while nothing else happened. */
export function applicationStatus(application: Application): ApplicationEventKind {
  return lastEvent(application).kind;
}

/** The day of the latest event (`YYYY-MM-DD`). */
export function lastEventOn(application: Application): string {
  return lastEvent(application).on;
}

function lastEvent(application: Application): ApplicationEvent {
  // The timeline is kept in order, but stored data may come from a file written by hand: pick the latest day, the later entry of a tie.
  // A "no-answer" event that an earlier version stored does not count: that state is derived, and a new event cancels it.
  let latest = application.events[0] as ApplicationEvent;
  for (const event of application.events) if (event.kind !== "no-answer" && event.on >= latest.on) latest = event;
  return latest;
}

/** The period after which silence shows as "no answer" or "overdue", in days, until the user chooses another. */
export const DEFAULT_NO_ANSWER_DAYS = 30;

/** Whether `value` is a period the user may choose: a positive whole number of days. */
export function isNoAnswerPeriod(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** What the log shows for an application: its real status, or "overdue" or "no-answer" derived from silence. */
export type ApplicationDisplayStatus = ApplicationEventKind | "overdue";

/**
 * What the application log shows for `application` on the day `today` (`YYYY-MM-DD`), derived from the timeline and
 * `periodDays`; nothing is stored, so changing the period or adding an event changes the result at once.
 *
 * Without a rejection or an offer, an application whose last event is older than `periodDays` shows "overdue" when
 * an invitation exists and "no-answer" when none does; otherwise it shows its real status (`applicationStatus`). A last
 * event exactly `periodDays` ago is not yet older. Throws `INVALID_CONFIG` for a period that is not a positive whole number.
 */
export function applicationDisplayStatus(application: Application, today: string, periodDays: number): ApplicationDisplayStatus {
  if (!isNoAnswerPeriod(periodDays)) throw new JobRadarError("INVALID_CONFIG", `The no-answer period must be a positive whole number of days, not ${String(periodDays)}.`);
  const status = applicationStatus(application);
  const kinds = application.events.map(({ kind }) => kind);
  if (kinds.includes("rejection") || kinds.includes("offer")) return status;
  if (daysBetween(lastEventOn(application), today) <= periodDays) return status;
  return kinds.includes("invitation") ? "overdue" : "no-answer";
}

/** The applications newest first: by the day of application, then by the latest event, then by id so that the order is stable. */
export function applicationsNewestFirst(applications: readonly Application[]): Application[] {
  const compare = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  return [...applications].sort((a, b) => compare(a.appliedOn, b.appliedOn) || compare(lastEventOn(a), lastEventOn(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
