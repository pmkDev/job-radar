import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { WORK_MODELS, type WorkModel } from "./posting.js";

/** The version of the label and dataset format; raised when the format changes so that older readers refuse newer data. */
export const LABEL_SCHEMA_VERSION = 1;

/** How well a posting fits a role variant: 0 does not fit at all, 3 fits very well. */
export const RATINGS = [0, 1, 2, 3] as const;

export type Rating = (typeof RATINGS)[number];

/** The posting as it was when the user rated it: its fields and its full text, so that the label survives the posting disappearing. */
export interface PostingSnapshot {
  /** The job id of the posting. */
  id: string;
  /** The id of the source the job came from. */
  sourceId: string;
  /** The label of that source. */
  source: string;
  company: string;
  title: string;
  department?: string;
  team?: string;
  employmentType?: string;
  locations: string[];
  workModel: WorkModel;
  remote: boolean;
  /** `YYYY-MM-DD`. */
  postedOn?: string;
  compensation?: string;
  url?: string;
  /** The full text of the posting. */
  text: string;
}

/** One rating of one posting for one role variant, with the frozen snapshot of the posting. */
export interface Label {
  schemaVersion: typeof LABEL_SCHEMA_VERSION;
  /** The id of the role variant the posting is rated for. */
  variantId: string;
  rating: Rating;
  /** The day of the last change of the rating, `YYYY-MM-DD`. */
  ratedOn: string;
  /** Frozen at the first rating; a later change of the rating keeps it. */
  snapshot: PostingSnapshot;
}

/** The longest rating criteria text, in characters: a few sentences, not a document. */
export const CRITERIA_MAX_LENGTH = 2000;

/**
 * Labels as one file or one evaluation set: the format the app exports and the evaluation runner reads. The rating
 * criteria are a short free text that travels with the labels, so that later ratings stay consistent with earlier ones.
 */
export interface LabelDataset {
  schemaVersion: typeof LABEL_SCHEMA_VERSION;
  /** How the user rates, in their own words; empty when not written down. Absent in a file that says nothing about it: replacing a dataset by one without keeps the saved criteria. */
  criteria?: string;
  labels: Label[];
}

type Fields = Record<string, unknown>;

function invalid(where: string, detail: string): JobRadarError {
  return new JobRadarError("INVALID_LABEL", `Invalid label data: ${where}: ${detail}`);
}

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objectAt(where: string, value: unknown, allowed: readonly string[]): Fields {
  if (!isRecord(value)) throw invalid(where, "expected an object");
  for (const field of Object.keys(value)) if (!allowed.includes(field)) throw invalid(where, `unknown field "${field}"`);
  return value;
}

function textAt(where: string, fields: Fields, name: string, { empty = false } = {}): string {
  const value = fields[name];
  if (typeof value !== "string" || (!empty && value.trim() === "")) throw invalid(`${where}.${name}`, empty ? "expected a text" : "expected a non-empty text");
  return value;
}

function optionalTextAt(where: string, fields: Fields, name: string): string | undefined {
  return fields[name] === undefined ? undefined : textAt(where, fields, name, { empty: true });
}

function dayAt(where: string, fields: Fields, name: string): string {
  const value = textAt(where, fields, name);
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw invalid(`${where}.${name}`, "expected a day as YYYY-MM-DD");
  }
  return value;
}

function parseSnapshot(where: string, value: unknown): PostingSnapshot {
  const fields = objectAt(where, value, ["id", "sourceId", "source", "company", "title", "department", "team", "employmentType", "locations", "workModel", "remote", "postedOn", "compensation", "url", "text"]);
  const { locations, workModel, remote } = fields;
  if (!Array.isArray(locations) || !locations.every((place) => typeof place === "string")) throw invalid(`${where}.locations`, "expected a list of texts");
  if (typeof workModel !== "string" || !WORK_MODELS.some((model) => model === workModel)) throw invalid(`${where}.workModel`, `expected one of ${WORK_MODELS.join(", ")}`);
  if (typeof remote !== "boolean") throw invalid(`${where}.remote`, "expected true or false");
  const optional = (name: "department" | "team" | "employmentType" | "compensation" | "url") => {
    const text = optionalTextAt(where, fields, name);
    return text === undefined ? {} : { [name]: text };
  };
  return {
    id: textAt(where, fields, "id"),
    sourceId: textAt(where, fields, "sourceId"),
    // A source may leave a name empty; the snapshot keeps the posting as it was, so only the ids must be there.
    source: textAt(where, fields, "source", { empty: true }),
    company: textAt(where, fields, "company", { empty: true }),
    title: textAt(where, fields, "title", { empty: true }),
    ...optional("department"),
    ...optional("team"),
    ...optional("employmentType"),
    locations: [...(locations as string[])],
    workModel: workModel as WorkModel,
    remote,
    ...(fields["postedOn"] === undefined ? {} : { postedOn: dayAt(where, fields, "postedOn") }),
    ...optional("compensation"),
    ...optional("url"),
    text: textAt(where, fields, "text", { empty: true }),
  };
}

function readSchemaVersion(where: string, fields: Fields): void {
  const version = fields["schemaVersion"];
  if (typeof version === "number" && version > LABEL_SCHEMA_VERSION) {
    throw invalid(where, `written by a newer version of job-radar (schema version ${version}; this one reads up to ${LABEL_SCHEMA_VERSION}): update the app`);
  }
  if (version !== LABEL_SCHEMA_VERSION) throw invalid(`${where}.schemaVersion`, `expected ${LABEL_SCHEMA_VERSION}`);
}

/** A label from untrusted data. Throws `INVALID_LABEL` with a message that names the field at fault. */
export function parseLabel(value: unknown, where = "label"): Label {
  const fields = objectAt(where, value, ["schemaVersion", "variantId", "rating", "ratedOn", "snapshot"]);
  readSchemaVersion(where, fields);
  const { rating } = fields;
  if (!RATINGS.some((allowed) => allowed === rating)) throw invalid(`${where}.rating`, "expected 0, 1, 2 or 3");
  return {
    schemaVersion: LABEL_SCHEMA_VERSION,
    variantId: textAt(where, fields, "variantId"),
    rating: rating as Rating,
    ratedOn: dayAt(where, fields, "ratedOn"),
    snapshot: parseSnapshot(`${where}.snapshot`, fields["snapshot"]),
  };
}

/** Rating criteria from untrusted data: a text of at most `CRITERIA_MAX_LENGTH` characters. Throws `INVALID_LABEL`. */
export function parseCriteria(value: unknown, where = "criteria"): string {
  if (typeof value !== "string") throw invalid(where, "expected a text");
  if (value.length > CRITERIA_MAX_LENGTH) throw invalid(where, `expected at most ${CRITERIA_MAX_LENGTH} characters, got ${value.length}`);
  return value;
}

/** A dataset from untrusted data. Throws `INVALID_LABEL`, also for two labels of the same posting and variant. */
export function parseLabelDataset(value: unknown): LabelDataset {
  const fields = objectAt("dataset", value, ["schemaVersion", "criteria", "labels"]);
  readSchemaVersion("dataset", fields);
  const criteria = fields["criteria"] === undefined ? undefined : parseCriteria(fields["criteria"], "dataset.criteria");
  const { labels } = fields;
  if (!Array.isArray(labels)) throw invalid("dataset.labels", "expected a list");
  const seen = new Set<string>();
  const parsed = labels.map((label, index) => {
    const one = parseLabel(label, `dataset.labels[${index}]`);
    const key = labelDocumentId(one.variantId, one.snapshot.id);
    if (seen.has(key)) throw invalid(`dataset.labels[${index}]`, `a second label of posting ${one.snapshot.id} for variant ${one.variantId}`);
    seen.add(key);
    return one;
  });
  return { schemaVersion: LABEL_SCHEMA_VERSION, ...(criteria === undefined ? {} : { criteria }), labels: parsed };
}

/** A dataset from the text of a file. Throws `INVALID_LABEL` for text that is no JSON and for everything `parseLabelDataset` refuses. */
export function parseLabelDatasetText(text: string): LabelDataset {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("dataset", "the file is not valid JSON");
  }
  return parseLabelDataset(value);
}

/** The text of a dataset file: the schema version, the criteria and the labels. Checks the dataset first, so that no invalid file is written. */
export function serializeLabelDataset(dataset: LabelDataset): string {
  const checked = parseLabelDataset(dataset);
  return `${JSON.stringify({ schemaVersion: checked.schemaVersion, criteria: checked.criteria ?? "", labels: checked.labels }, null, 2)}\n`;
}

/** What a rating is made of. `snapshot` is needed for the first rating of a posting and variant (without it that rating rejects with `INVALID_LABEL`); a later one keeps the snapshot that is stored and needs none. */
export interface RatingRequest {
  variantId: string;
  /** The job id of the posting. */
  postingId: string;
  rating: Rating;
  /** The day of the rating, `YYYY-MM-DD`. */
  ratedOn: string;
  snapshot?: PostingSnapshot;
}

/** Where the user's labels are kept. A label is one rating of one posting for one variant. */
export interface LabelStore {
  /** Every stored label. A stored value that cannot be read rejects with `INVALID_LABEL` and stays as it is. */
  list(): Promise<Label[]>;
  /** Like `list`, but a stored value that cannot be read is reported in `unreadable` and left as it is, instead of rejecting. */
  listReadable(): Promise<{ labels: Label[]; unreadable: string[] }>;
  /**
   * Stores the rating. When the posting is already rated for the variant, only the rating and the date change and the
   * first snapshot is kept; a given `request.snapshot` is then not used. Returns the label as stored.
   */
  rate(request: RatingRequest): Promise<Label>;
  /** Removes the rating of the posting for the variant; does nothing when there is none. */
  remove(variantId: string, postingId: string): Promise<void>;
  /** The rating criteria; empty when none are written down. Rejects with `INVALID_LABEL` when the stored text cannot be read. */
  criteria(): Promise<string>;
  /** The labels with the rating criteria: what an export writes. Rejects with `INVALID_LABEL` like `list`. */
  dataset(): Promise<LabelDataset>;
  /** Stores the rating criteria in place of the earlier ones; an empty text removes them. Rejects with `INVALID_LABEL` for a text over `CRITERIA_MAX_LENGTH`. */
  setCriteria(criteria: string): Promise<void>;
  /**
   * Replaces the labels, and the criteria when `dataset` has them (without, the saved criteria stay), with those of
   * `dataset`. The dataset is checked first: an invalid one rejects with `INVALID_LABEL` and nothing changes. The writes
   * themselves are not atomic: the new labels are written before the others are removed, so that a failing write never
   * leaves fewer labels than before, but it can leave old and new labels mixed.
   */
  replaceDataset(dataset: LabelDataset): Promise<void>;
}

/** The id of the criteria in the document store. A label id always holds a slash, so the two never meet. */
const CRITERIA_ID = "criteria";

/** The id of a label in the document store: variant and posting, each encoded so that neither holds a slash. */
function labelDocumentId(variantId: string, postingId: string): string {
  return `${encodeURIComponent(variantId)}/${encodeURIComponent(postingId)}`;
}

/** The label store on a document store; each label is one document, so that changing one never rewrites the others. */
export function labelStoreOn(documents: DocumentStore): LabelStore {
  const read = (stored: unknown, id: string): Label => {
    try {
      return parseLabel(stored);
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_LABEL", `The stored label ${id} cannot be read and was left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const list = async (): Promise<Label[]> => {
    const ids = (await documents.ids()).filter((id) => id !== CRITERIA_ID);
    const labels: Label[] = [];
    for (const id of ids) {
      const stored = await documents.get(id);
      if (stored !== undefined) labels.push(read(stored, id));
    }
    return labels;
  };
  const listReadable = async (): Promise<{ labels: Label[]; unreadable: string[] }> => {
    const ids = (await documents.ids()).filter((id) => id !== CRITERIA_ID);
    const labels: Label[] = [];
    const unreadable: string[] = [];
    for (const id of ids) {
      const stored = await documents.get(id);
      if (stored === undefined) continue;
      try {
        labels.push(read(stored, id));
      } catch (error) {
        if (!(error instanceof JobRadarError)) throw error;
        unreadable.push(error.message);
      }
    }
    return { labels, unreadable };
  };
  const readCriteria = async (): Promise<string> => {
    const stored = await documents.get(CRITERIA_ID);
    if (stored === undefined) return "";
    try {
      return parseCriteria(isRecord(stored) ? stored["text"] : undefined, "criteria");
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_LABEL", `The stored criteria cannot be read and were left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const writeCriteria = (criteria: string): Promise<void> => (criteria === "" ? documents.remove(CRITERIA_ID) : documents.put(CRITERIA_ID, { text: criteria }));
  // Writes run one after another, so two quick ratings of the same posting never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    list,
    listReadable,
    rate: (request) =>
      enqueue(async () => {
        const id = labelDocumentId(request.variantId, request.postingId);
        if (request.snapshot !== undefined && request.snapshot.id !== request.postingId) {
          throw invalid("snapshot.id", `the snapshot is of posting ${request.snapshot.id}, not of ${request.postingId}`);
        }
        const stored = await documents.get(id);
        const frozen = stored === undefined ? request.snapshot : read(stored, id).snapshot;
        const label = parseLabel({ schemaVersion: LABEL_SCHEMA_VERSION, variantId: request.variantId, rating: request.rating, ratedOn: request.ratedOn, snapshot: frozen });
        await documents.put(id, label);
        return label;
      }),
    remove: (variantId, postingId) => enqueue(() => documents.remove(labelDocumentId(variantId, postingId))),
    criteria: readCriteria,
    async dataset() {
      return { schemaVersion: LABEL_SCHEMA_VERSION, criteria: await readCriteria(), labels: await list() };
    },
    setCriteria: (criteria) => enqueue(() => writeCriteria(parseCriteria(criteria))),
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseLabelDataset(dataset);
        const keep = new Set<string>();
        for (const label of checked.labels) {
          const id = labelDocumentId(label.variantId, label.snapshot.id);
          keep.add(id);
          await documents.put(id, label);
        }
        if (checked.criteria !== undefined) await writeCriteria(checked.criteria);
        for (const id of await documents.ids()) if (id !== CRITERIA_ID && !keep.has(id)) await documents.remove(id);
      }),
  };
}
