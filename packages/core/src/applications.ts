import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { fieldParser } from "./field-parser.js";
import { parsePostingSnapshot, type PostingSnapshot } from "./posting-snapshot.js";

/** The version of the application format; raised when the format changes so that older readers refuse newer data. */
export const APPLICATION_SCHEMA_VERSION = 1;

/** What can happen to an application, in the words of the application log. "applied" always comes first. */
export const APPLICATION_EVENT_KINDS = ["applied", "acknowledged", "invitation", "interview", "offer", "rejection", "no-answer"] as const;

export type ApplicationEventKind = (typeof APPLICATION_EVENT_KINDS)[number];

/** The longest excerpt of a mail an event may hold, in characters. */
export const MAX_EXCERPT_CHARS = 500;

/** One dated step of an application. */
export interface ApplicationEvent {
  kind: ApplicationEventKind;
  /** `YYYY-MM-DD`. */
  on: string;
  /** The passage of a confirmed mail the user picked (already redacted); the only part of a mail that is stored. Absent when none was picked. */
  excerpt?: string;
}

/**
 * One application: the posting as it was when the user applied (frozen, with its full text where that could be
 * loaded), the role variant it was for, the date, the notes and the dated events, the first of which is "applied".
 */
export interface Application {
  schemaVersion: typeof APPLICATION_SCHEMA_VERSION;
  /** Names the application within the store; for an application made by marking a posting applied, the job id of the posting. */
  id: string;
  /** The role variant that was active when the user applied; absent when none was. */
  variantId?: string;
  /** `YYYY-MM-DD`; the day of the first event. */
  appliedOn: string;
  /** The posting as it was; its text is empty when `textMissing` is set. */
  snapshot: PostingSnapshot;
  /** Whether the text of the posting could not be loaded when the application was made. */
  textMissing: boolean;
  /** Free notes of the user; empty when there are none. */
  notes: string;
  /** The id of the CV version that was sent; absent when not linked. */
  cvVersionId?: string;
  /** At least one event; the first is "applied" on `appliedOn`. */
  events: ApplicationEvent[];
}

/** Applications as one file or one backup section. */
export interface ApplicationDataset {
  schemaVersion: typeof APPLICATION_SCHEMA_VERSION;
  applications: Application[];
}

const parser = fieldParser("INVALID_APPLICATION", "application data");
const { invalid, objectAt, textAt, dayAt, schemaVersionAt } = parser;

function parseExcerpt(where: string, fields: Record<string, unknown>): { excerpt: string } | Record<string, never> {
  if (fields["excerpt"] === undefined) return {};
  const excerpt = textAt(where, fields, "excerpt");
  if (excerpt.length > MAX_EXCERPT_CHARS) throw invalid(`${where}.excerpt`, `expected at most ${MAX_EXCERPT_CHARS} characters`);
  return { excerpt };
}

function parseEvents(where: string, value: unknown, appliedOn: string): ApplicationEvent[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid(where, "expected a list with at least the event applied");
  const events = value.map((item, index): ApplicationEvent => {
    const at = `${where}[${index}]`;
    const fields = objectAt(at, item, ["kind", "on", "excerpt"]);
    const { kind } = fields;
    const known = APPLICATION_EVENT_KINDS.find((allowed) => allowed === kind);
    if (known === undefined) throw invalid(`${at}.kind`, `expected one of ${APPLICATION_EVENT_KINDS.join(", ")}`);
    return { kind: known, on: dayAt(at, fields, "on"), ...parseExcerpt(at, fields) };
  });
  const [first] = events;
  if (first?.kind !== "applied") throw invalid(`${where}[0].kind`, 'expected "applied": the first event is the application itself');
  if (first.on !== appliedOn) throw invalid(`${where}[0].on`, `expected the day of the application, ${appliedOn}`);
  return events;
}

/** An application from untrusted data. Throws `INVALID_APPLICATION` with a message that names the field at fault. */
export function parseApplication(value: unknown, where = "application"): Application {
  const fields = objectAt(where, value, ["schemaVersion", "id", "variantId", "appliedOn", "snapshot", "textMissing", "notes", "cvVersionId", "events"]);
  schemaVersionAt(where, fields, APPLICATION_SCHEMA_VERSION);
  const { textMissing } = fields;
  if (typeof textMissing !== "boolean") throw invalid(`${where}.textMissing`, "expected true or false");
  const snapshot = parsePostingSnapshot(parser, `${where}.snapshot`, fields["snapshot"]);
  if (textMissing && snapshot.text !== "") throw invalid(`${where}.textMissing`, "expected the snapshot to have no text when the text is missing");
  const appliedOn = dayAt(where, fields, "appliedOn");
  const variantId = fields["variantId"] === undefined ? undefined : textAt(where, fields, "variantId");
  const cvVersionId = fields["cvVersionId"] === undefined ? undefined : textAt(where, fields, "cvVersionId");
  return {
    schemaVersion: APPLICATION_SCHEMA_VERSION,
    id: textAt(where, fields, "id"),
    ...(variantId === undefined ? {} : { variantId }),
    appliedOn,
    snapshot,
    textMissing,
    notes: textAt(where, fields, "notes", { empty: true }),
    ...(cvVersionId === undefined ? {} : { cvVersionId }),
    events: parseEvents(`${where}.events`, fields["events"], appliedOn),
  };
}

/** A dataset from untrusted data. Throws `INVALID_APPLICATION`, also for two applications with the same id. */
export function parseApplicationDataset(value: unknown): ApplicationDataset {
  const fields = objectAt("dataset", value, ["schemaVersion", "applications"]);
  schemaVersionAt("dataset", fields, APPLICATION_SCHEMA_VERSION);
  const { applications } = fields;
  if (!Array.isArray(applications)) throw invalid("dataset.applications", "expected a list");
  const seen = new Set<string>();
  const parsed = applications.map((item, index) => {
    const application = parseApplication(item, `dataset.applications[${index}]`);
    if (seen.has(application.id)) throw invalid(`dataset.applications[${index}]`, `a second application with id ${application.id}`);
    seen.add(application.id);
    return application;
  });
  return { schemaVersion: APPLICATION_SCHEMA_VERSION, applications: parsed };
}

/** What an application is made of when the user marks a posting applied. */
export interface NewApplication {
  /** The frozen posting. Its `text` is ignored: pass the loaded text as `text`. */
  snapshot: Omit<PostingSnapshot, "text">;
  /** The full text of the posting; undefined when it could not be loaded, which the application then says. */
  text: string | undefined;
  /** The role variant that was active. */
  variantId?: string | undefined;
  /** `YYYY-MM-DD`. */
  appliedOn: string;
}

/** The application of the posting `snapshot.id`: its first event is "applied" on `appliedOn`. Throws `INVALID_APPLICATION` for values that are not valid. */
export function applicationFor({ snapshot, text, variantId, appliedOn }: NewApplication): Application {
  return parseApplication({
    schemaVersion: APPLICATION_SCHEMA_VERSION,
    id: snapshot.id,
    ...(variantId === undefined ? {} : { variantId }),
    appliedOn,
    snapshot: { ...snapshot, text: text ?? "" },
    textMissing: text === undefined,
    notes: "",
    events: [{ kind: "applied", on: appliedOn }],
  });
}

/** Whether the user has put something into the application that unmarking the posting would lose: an event beyond "applied", or notes. */
export function hasProgress(application: Application): boolean {
  return application.events.some(({ kind }) => kind !== "applied") || application.notes.trim() !== "";
}

/** The application with another day of application: the date and the first event move together. Other events keep their days. */
export function withAppliedOn(application: Application, appliedOn: string): Application {
  const [first, ...rest] = application.events;
  return parseApplication({ ...application, appliedOn, events: first ? [{ ...first, on: appliedOn }, ...rest] : application.events });
}

/** Where the user's applications are kept. */
export interface ApplicationStore {
  /** Every stored application, in a stable order. A stored value that cannot be read rejects with `INVALID_APPLICATION` and stays as it is. */
  list(): Promise<Application[]>;
  /** The application with the id; undefined when there is none. */
  get(id: string): Promise<Application | undefined>;
  /** Stores the application unless one with its id is already stored, which is kept as it is. Returns the application that is stored. */
  create(application: Application): Promise<Application>;
  /** Replaces the application `id` with what `change` returns for it; does nothing and returns undefined when there is none. The result must be valid and keep the id. Returns the application as stored. */
  update(id: string, change: (current: Application) => Application): Promise<Application | undefined>;
  /** Removes the application; does nothing when there is none. */
  remove(id: string): Promise<void>;
  /** The applications as a dataset: what a backup writes. Rejects with `INVALID_APPLICATION` like `list`. */
  dataset(): Promise<ApplicationDataset>;
  /**
   * Replaces the applications with those of `dataset`, which is checked first: an invalid one rejects with
   * `INVALID_APPLICATION` and nothing changes. The writes themselves are not atomic: the new applications are written
   * before the others are removed, so that a failing write never leaves fewer applications than before.
   */
  replaceDataset(dataset: ApplicationDataset): Promise<void>;
}

/** The application store on a document store; each application is one document, so that changing one never rewrites the others. */
export function applicationStoreOn(documents: DocumentStore): ApplicationStore {
  const documentId = (id: string) => encodeURIComponent(id);
  const read = (stored: unknown, id: string): Application => {
    try {
      return parseApplication(stored);
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_APPLICATION", `The stored application ${id} cannot be read and was left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const list = async (): Promise<Application[]> => {
    const applications: Application[] = [];
    for (const id of await documents.ids()) {
      const stored = await documents.get(id);
      if (stored !== undefined) applications.push(read(stored, id));
    }
    return applications;
  };
  // Writes run one after another, so two quick changes never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    list,
    async get(id) {
      const stored = await documents.get(documentId(id));
      return stored === undefined ? undefined : read(stored, id);
    },
    create: (application) =>
      enqueue(async () => {
        const checked = parseApplication(application);
        const id = documentId(checked.id);
        const stored = await documents.get(id);
        if (stored !== undefined) return read(stored, checked.id);
        await documents.put(id, checked);
        return checked;
      }),
    update: (id, change) =>
      enqueue(async () => {
        const stored = await documents.get(documentId(id));
        if (stored === undefined) return undefined;
        const next = parseApplication(change(read(stored, id)));
        if (next.id !== id) throw invalid("application.id", `expected the id ${id} to stay`);
        await documents.put(documentId(id), next);
        return next;
      }),
    remove: (id) => enqueue(() => documents.remove(documentId(id))),
    async dataset() {
      return { schemaVersion: APPLICATION_SCHEMA_VERSION, applications: await list() };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseApplicationDataset(dataset);
        const keep = new Set<string>();
        for (const application of checked.applications) {
          const id = documentId(application.id);
          keep.add(id);
          await documents.put(id, application);
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}
