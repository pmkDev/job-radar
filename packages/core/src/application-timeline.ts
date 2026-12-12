import { APPLICATION_EVENT_KINDS, parseApplication, type Application, type ApplicationEvent, type ApplicationEventKind } from "./applications.js";
import { isDay } from "./day.js";
import { JobRadarError } from "./errors.js";

/** The kinds the user can add to the timeline: "applied" is the application itself and always the first event. */
export const ADDABLE_EVENT_KINDS: readonly ApplicationEventKind[] = APPLICATION_EVENT_KINDS.filter((kind) => kind !== "applied");

const invalid = (detail: string) => new JobRadarError("INVALID_APPLICATION", `Invalid application event: ${detail}`);

/** Events after "applied" by day; events on one day keep the order of the timeline, which is the order they were added in. */
function inOrder(first: ApplicationEvent, rest: readonly ApplicationEvent[]): ApplicationEvent[] {
  return [first, ...rest.map((event, index) => ({ event, index })).sort((a, b) => (a.event.on < b.event.on ? -1 : a.event.on > b.event.on ? 1 : a.index - b.index)).map(({ event }) => event)];
}

/** Checks an event the user wants in the timeline of `application`; throws `INVALID_APPLICATION` for a day that does not exist, one before the application, or the kind "applied". */
function checked(application: Application, event: ApplicationEvent): ApplicationEvent {
  if (event.kind === "applied") throw invalid('the first event "applied" is the application itself; it cannot be added again');
  if (!isDay(event.on)) throw invalid("expected a day as YYYY-MM-DD");
  if (event.on < application.appliedOn) throw invalid(`the day ${event.on} is before the application on ${application.appliedOn}`);
  return { kind: event.kind, on: event.on };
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
 * its day is the day of the application). Throws `INVALID_APPLICATION` for an invalid replacement or index.
 */
export function withEventChanged(application: Application, index: number, event: ApplicationEvent): Application {
  const [first, ...rest] = application.events;
  if (!first || !Number.isInteger(index) || index < 1 || index >= application.events.length) throw invalid(`no event to change at ${index}`);
  return withEvents(application, first, rest.map((current, at) => (at === index - 1 ? checked(application, event) : current)));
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
  let latest = application.events[0] as ApplicationEvent;
  for (const event of application.events) if (event.on >= latest.on) latest = event;
  return latest;
}

/** The applications newest first: by the day of application, then by the latest event, then by id so that the order is stable. */
export function applicationsNewestFirst(applications: readonly Application[]): Application[] {
  const compare = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  return [...applications].sort((a, b) => compare(a.appliedOn, b.appliedOn) || compare(lastEventOn(a), lastEventOn(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
