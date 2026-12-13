import {
  ADDABLE_EVENT_KINDS,
  applicationDisplayStatus,
  cvVersionOf,
  isBackfilled,
  lastEventOn,
  withEventAdded,
  withEventChanged,
  withEventRemoved,
  withMailRecorded,
  withNotes,
  type Application,
  type ApplicationEventKind,
  type ApplicationStore,
  type CvVersionStore,
  type MailRecord,
  type ProfileVariant,
} from "@job-radar/core";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { isWebUrl } from "../radar.js";
import { ApplicationBackfillForm } from "./ApplicationBackfillForm.js";
import { ApplicationStatistics } from "./ApplicationStatistics.js";
import { MailPasteDialog, type MailClassifyActions } from "./MailPasteDialog.js";
import { PostingText } from "./PostingText.js";
import { RejectionSummary, type RejectionSummaryActions } from "./RejectionSummary.js";
import { useApplicationLog, type ApplicationLogState } from "./use-application-log.js";
import type { ApplicationLogRoute } from "./use-application-log-route.js";

/** The day and the period the status is derived from; `periodDays` is the setting for "no answer" and "overdue". */
interface StatusClock {
  /** `YYYY-MM-DD`. */
  today: string;
  periodDays: number;
}

interface ApplicationLogProps {
  store: ApplicationStore;
  /** Where the CV versions are kept, to show the date of the linked one; without it (or when the version is gone) the log shows the version's id. */
  cvVersionStore?: CvVersionStore | undefined;
  messages: Messages;
  route: ApplicationLogRoute;
  clock: StatusClock;
  /** The role variants of the profile, to name the variant of an application; an id that is not among them is shown as it is. */
  variants: readonly ProfileVariant[];
  /** The mail classification task as the user set it up, for the paste dialog; without it the dialog only redacts. */
  classify?: MailClassifyActions | undefined;
  /** The rejection summary task as the user set it up; without it the log has no summary section. */
  rejectionSummary?: RejectionSummaryActions | undefined;
  /** The button that opens the sidebar on narrow screens. */
  menu?: ComponentChildren;
  /** A new id for an application added with the backfill form; defaults to a random UUID. */
  newId?: () => string;
}

type Ready = Extract<ApplicationLogState, { name: "ready" }>;

/** The day field of the event form: a day written `YYYY-MM-DD`, which the browser's date input also produces. */
function DayInput({ value, label, onInput }: { value: string; label: string; onInput: (value: string) => void }) {
  return (
    <label>
      {label}
      <input type="date" value={value} onInput={(event) => onInput(event.currentTarget.value)} />
    </label>
  );
}

interface EventFormProps {
  messages: Messages;
  initial: { kind: ApplicationEventKind; on: string };
  submitLabel: string;
  /** Tries the event; returns why it is refused, or undefined when it was taken. */
  onSubmit: (event: { kind: ApplicationEventKind; on: string }) => Promise<string | undefined>;
  onCancel?: (() => void) | undefined;
}

/** A kind and a day. A day that is not a real day or lies before the application is refused with the reason, and nothing changes. */
function EventForm({ messages, initial, submitLabel, onSubmit, onCancel }: EventFormProps) {
  const text = messages.applicationLog;
  const [kind, setKind] = useState(initial.kind);
  const [on, setOn] = useState(initial.on);
  const [problem, setProblem] = useState<string | undefined>();
  return (
    <form
      class="application-event-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setProblem(await onSubmit({ kind, on }));
      }}
    >
      <label>
        {text.eventKind}
        <select value={kind} onChange={(event) => setKind(event.currentTarget.value as ApplicationEventKind)}>
          {ADDABLE_EVENT_KINDS.map((option) => (
            <option key={option} value={option} selected={option === kind}>
              {text.kinds[option]}
            </option>
          ))}
        </select>
      </label>
      <DayInput value={on} label={text.eventDay} onInput={setOn} />
      <button type="submit">{submitLabel}</button>
      {onCancel && (
        <button type="button" class="plain" onClick={onCancel}>
          {text.cancel}
        </button>
      )}
      {problem !== undefined && (
        <p class="problem" role="alert" data-part="event-problem">
          {text.invalidDay(problem)}
        </p>
      )}
    </form>
  );
}

/** Why an event is refused, from the core's check; undefined when it is acceptable. */
function refusal(attempt: () => Application): string | undefined {
  try {
    attempt();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^Invalid application event: /, "") : String(error);
  }
}

function Timeline({ application, messages, log }: { application: Application; messages: Messages; log: Ready }) {
  const text = messages.applicationLog;
  const [editing, setEditing] = useState<number | undefined>();
  return (
    <section class="application-timeline" aria-label={text.timeline}>
      <h3>{text.timeline}</h3>
      <ol>
        {application.events.map((event, index) => {
          const kind = text.kinds[event.kind];
          const day = messages.day(event.on);
          return (
            <li key={`${index}-${event.kind}-${event.on}`} data-kind={event.kind}>
              {editing === index ? (
                <EventForm
                  messages={messages}
                  initial={event}
                  submitLabel={text.save}
                  onCancel={() => setEditing(undefined)}
                  onSubmit={async (next) => {
                    const problem = refusal(() => withEventChanged(application, index, next));
                    if (problem !== undefined) return problem;
                    if (await log.change(application.id, (current) => withEventChanged(current, index, next))) setEditing(undefined);
                    return undefined;
                  }}
                />
              ) : (
                <>
                  <span class="event-kind">{kind}</span> <time dateTime={event.on}>{day}</time>
                  {event.excerpt !== undefined && (
                    <q class="event-excerpt" data-part="excerpt">
                      {event.excerpt}
                    </q>
                  )}
                  {index > 0 && (
                    <span class="event-actions">
                      <button type="button" class="plain" aria-label={text.editEvent(kind, day)} onClick={() => setEditing(index)}>
                        {text.edit}
                      </button>
                      <button type="button" class="plain" aria-label={text.removeEvent(kind, day)} onClick={() => void log.change(application.id, (current) => withEventRemoved(current, index))}>
                        {text.remove}
                      </button>
                    </span>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {application.events.length === 1 && <p class="detail-note">{text.timelineEmpty}</p>}
      <h4>{text.addEvent}</h4>
      <EventForm
        // A new form after each added event starts from the day of that event.
        key={application.events.length}
        messages={messages}
        initial={{ kind: "acknowledged", on: application.events[application.events.length - 1]?.on ?? application.appliedOn }}
        submitLabel={text.add}
        onSubmit={async (event) => {
          const problem = refusal(() => withEventAdded(application, event));
          if (problem !== undefined) return problem;
          await log.change(application.id, (current) => withEventAdded(current, event));
          return undefined;
        }}
      />
    </section>
  );
}

function Notes({ application, messages, log }: { application: Application; messages: Messages; log: Ready }) {
  const text = messages.applicationLog;
  const [draft, setDraft] = useState(application.notes);
  const [saved, setSaved] = useState(false);
  const save = async () => {
    if (draft === application.notes) return;
    setSaved(await log.change(application.id, (current) => withNotes(current, draft)));
  };
  return (
    <section class="application-notes" aria-label={text.notes}>
      <h3>{text.notes}</h3>
      <textarea
        aria-label={text.notes}
        rows={8}
        value={draft}
        onInput={(event) => {
          setDraft(event.currentTarget.value);
          setSaved(false);
        }}
        onBlur={() => void save()}
      />
      <p class="detail-note">{text.notesHint}</p>
      <button type="button" disabled={draft === application.notes} onClick={() => void save()}>
        {text.saveNotes}
      </button>
      {saved && draft === application.notes && (
        <p class="detail-note" role="status">
          {text.notesSaved}
        </p>
      )}
    </section>
  );
}

/** The label of what the log shows for an application: its real status, or "no answer" and "overdue" derived from silence. */
function statusLabel(application: Application, messages: Messages, clock: StatusClock): string {
  const shown = applicationDisplayStatus(application, clock.today, clock.periodDays);
  return shown === "overdue" ? messages.applicationLog.overdue : messages.applicationLog.kinds[shown];
}

function ApplicationDetail({ application, messages, log, variants, route, menu, clock, cvVersionStore }: { cvVersionStore: CvVersionStore | undefined; application: Application; messages: Messages; log: Ready; variants: readonly ProfileVariant[]; route: ApplicationLogRoute; menu: ComponentChildren; clock: StatusClock }) {
  const text = messages.applicationLog;
  const { snapshot } = application;
  const byHand = isBackfilled(application);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), [application.id]);
  const [cvSavedAt, setCvSavedAt] = useState<string | undefined>();
  useEffect(() => {
    setCvSavedAt(undefined);
    if (!cvVersionStore || application.cvVersionId === undefined) return;
    let current = true;
    cvVersionOf(cvVersionStore, application).then(
      (version) => current && setCvSavedAt(version?.savedAt),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [cvVersionStore, application.cvVersionId]);
  const shownStatus = applicationDisplayStatus(application, clock.today, clock.periodDays);
  const derived = shownStatus === "overdue" || shownStatus === "no-answer";
  const variant = application.variantId === undefined ? undefined : (variants.find(({ id }) => id === application.variantId)?.label ?? application.variantId);
  const stated = (value: string | undefined) => (value === undefined || value === "" ? messages.detail.notStated : value);
  const facts: [string, string][] = [
    [text.appliedOn, messages.day(application.appliedOn)],
    [text.variant, variant ?? text.noVariant],
    ...(application.cvVersionId === undefined ? [] : ([[text.cvVersion, cvSavedAt === undefined ? application.cvVersionId : text.cvVersionSaved(messages.day(cvSavedAt.slice(0, 10)))]] as [string, string][])),
    [messages.columns.locations, stated(snapshot.locations.join(", "))],
    [messages.columns.workModel, messages.workModels[snapshot.workModel]],
    [messages.columns.compensation, stated(snapshot.compensation)],
    [messages.columns.posted, snapshot.postedOn === undefined ? messages.detail.notStated : messages.day(snapshot.postedOn)],
    [messages.columns.source, stated(snapshot.source)],
  ];
  return (
    <div class="detail application-detail">
      <div class="detail-bar">
        {menu}
        <button type="button" class="plain" ref={back} onClick={route.backToList}>
          ← {text.back}
        </button>
      </div>
      <div class="detail-page">
        <article class="detail-main" aria-label={text.detailPage(snapshot.title, snapshot.company)}>
          <p class="detail-company">{snapshot.company}</p>
          <h2 class="detail-title">{snapshot.title}</h2>
          <p class="detail-status" data-part="status">
            {statusLabel(application, messages, clock)} · {messages.day(lastEventOn(application))}
          </p>
          {derived && (
            <p class="detail-note" data-part="silent-hint">
              {text.silentHint(clock.periodDays)}
            </p>
          )}
          <Timeline application={application} messages={messages} log={log} />
          <Notes application={application} messages={messages} log={log} />
          <section aria-label={text.posting}>
            <h3>{text.posting}</h3>
            <p class="detail-note">{byHand ? text.addedByHand : text.postingFrozen}</p>
            {application.textMissing ? (
              <p class="detail-note" data-part="text-missing">
                {byHand ? text.textNotGiven : text.textMissing}
              </p>
            ) : (
              <>
                {byHand && <p class="detail-note">{text.postingPasted}</p>}
                <PostingText text={snapshot.text} />
              </>
            )}
          </section>
        </article>
        <aside class="detail-card" aria-label={text.facts}>
          {snapshot.url !== undefined && isWebUrl(snapshot.url) && (
            <a class="open-posting" href={snapshot.url} target="_blank" rel="noopener noreferrer">
              {text.openPosting}
            </a>
          )}
          <h3>{text.facts}</h3>
          <dl class="facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}

function ApplicationList({ applications, messages, route, menu, clock, classify, rejectionSummary, variants, log, newId }: { applications: readonly Application[]; messages: Messages; route: ApplicationLogRoute; menu: ComponentChildren; clock: StatusClock; classify: MailClassifyActions | undefined; rejectionSummary: RejectionSummaryActions | undefined; variants: readonly ProfileVariant[]; log: Ready; newId: () => string }) {
  const text = messages.applicationLog;
  /** Puts a confirmed mail into an application; resolves to why it was refused, or undefined when it is stored. */
  const record = async (id: string, mail: MailRecord): Promise<string | undefined> => {
    const current = applications.find((application) => application.id === id);
    if (!current) return messages.mailPaste.match.notSaved;
    const problem = refusal(() => withMailRecorded(current, mail));
    if (problem !== undefined) return problem;
    return (await log.change(id, (stored) => withMailRecorded(stored, mail))) ? undefined : messages.mailPaste.match.notSaved;
  };
  const [pasting, setPasting] = useState(false);
  const pasteButton = useRef<HTMLButtonElement>(null);
  const closePaste = () => {
    setPasting(false);
    // The button comes back with the closed dialog; the focus goes to it.
    setTimeout(() => pasteButton.current?.focus(), 0);
  };
  const [adding, setAdding] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setAdding(false);
    // The button comes back with the closed form; the focus goes to it.
    setTimeout(() => opener.current?.focus(), 0);
  };
  return (
    <div class="application-log">
      <div class="application-log-bar">
        {menu}
        <h2>{text.title}</h2>
        {!adding && (
          <button type="button" ref={opener} onClick={() => setAdding(true)}>
            {text.backfill.open}
          </button>
        )}
        {!pasting && (
          <button type="button" ref={pasteButton} onClick={() => setPasting(true)}>
            {messages.mailPaste.open}
          </button>
        )}
      </div>
      {adding && <ApplicationBackfillForm messages={messages} newId={newId} onAdd={log.add} onClose={close} />}
      {pasting && <MailPasteDialog messages={messages} classify={classify} matching={{ applications, today: clock.today, record }} onClose={closePaste} />}
      {applications.length === 0 ? (
        <p class="empty">{text.empty}</p>
      ) : (
        <table class="jobs application-table" aria-label={text.listName}>
          <thead>
            <tr>
              <th scope="col">{text.columns.company}</th>
              <th scope="col">{text.columns.title}</th>
              <th scope="col">{text.columns.status}</th>
              <th scope="col">{text.columns.lastEvent}</th>
            </tr>
          </thead>
          <tbody>
            {applications.map((application) => (
              <tr key={application.id} data-application={application.id}>
                <td>{application.snapshot.company}</td>
                <th scope="row">
                  <button type="button" class="plain" aria-label={text.openApplication(application.snapshot.title, application.snapshot.company)} onClick={() => route.openApplication(application.id)}>
                    {application.snapshot.title}
                  </button>
                </th>
                <td data-part="status">{statusLabel(application, messages, clock)}</td>
                <td>
                  <time dateTime={lastEventOn(application)}>{messages.day(lastEventOn(application))}</time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {applications.length > 0 && <ApplicationStatistics applications={applications} messages={messages} variants={variants} today={clock.today} periodDays={clock.periodDays} />}
      {applications.length > 0 && rejectionSummary && <RejectionSummary applications={applications} messages={messages} actions={rejectionSummary} onOpen={route.openApplication} />}
    </div>
  );
}

/**
 * The application log, shown in place of the radar: a list of the applications newest first with company, title, status
 * and the day of the last event, and for one application its frozen posting, its facts, the timeline the user edits and
 * the notes; a form adds an application sent before using job-radar. The status is derived at read time: after the period without news it reads "no answer", or "overdue" after
 * an invitation (see `applicationDisplayStatus`). The page exists only where an application store exists.
 */
export function ApplicationLog({ store, cvVersionStore, messages, route, clock, variants, classify, rejectionSummary, menu, newId = () => `backfill:${crypto.randomUUID()}` }: ApplicationLogProps) {
  const log = useApplicationLog(store);
  const text = messages.applicationLog;
  if (log.name === "loading") {
    return (
      <p class="detail-note" role="status">
        {text.loading}
      </p>
    );
  }
  if (log.name === "failed") {
    return (
      <p class="problem" role="alert">
        {text.loadFailed(log.message)}
      </p>
    );
  }
  const { location } = route;
  const open = location.open && location.applicationId !== undefined ? log.applications.find(({ id }) => id === location.applicationId) : undefined;
  return (
    <>
      {log.saveProblem !== undefined && (
        <p class="problem" role="alert">
          {text.saveFailed(log.saveProblem)}
        </p>
      )}
      {open ? (
        <ApplicationDetail cvVersionStore={cvVersionStore} application={open} messages={messages} log={log} variants={variants} route={route} menu={menu} clock={clock} />
      ) : (
        <ApplicationList applications={log.applications} messages={messages} route={route} menu={menu} clock={clock} classify={classify} rejectionSummary={rejectionSummary} variants={variants} log={log} newId={newId} />
      )}
    </>
  );
}
