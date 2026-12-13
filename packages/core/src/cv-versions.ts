import type { Application, ApplicationStore } from "./applications.js";
import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { fieldParser, type Fields } from "./field-parser.js";
import type { CvLanguage, StructuredCv } from "./generate-cv.js";
import { CONTACT_KINDS } from "./profile.js";
import { CV_SECTION_KINDS } from "./prompts/cv-generation.js";

/** The version of the stored CV version format; raised when the format changes so that older readers refuse newer data. */
export const CV_VERSION_SCHEMA_VERSION = 1;

/** A line of the CV by its place: the index of its section and the index of the line within it. */
export interface CvLineRef {
  section: number;
  line: number;
}

/**
 * One saved CV: the posting it was made for (the id of the posting, which is the id of the application that the
 * posting's snapshot belongs to), the role variant, the checked structured CV (it carries the schema and prompt versions
 * and the model) and the lines the user explicitly confirmed although the evidence check found them unsupported.
 */
export interface CvVersion {
  schemaVersion: typeof CV_VERSION_SCHEMA_VERSION;
  /** Names the version; made by the store when the CV is saved. */
  id: string;
  /** The job id of the posting; also the id of the application for that posting. */
  postingId: string;
  /** The role variant the CV was made for; absent when none was. */
  variantId?: string;
  /** When the version was saved, as an ISO time. */
  savedAt: string;
  cv: StructuredCv;
  /** The lines of `cv` the user confirmed although they were unsupported, by place; empty when there are none. */
  confirmedLines: CvLineRef[];
}

/** What is given to save a CV; the store adds the id and the time. */
export interface NewCvVersion {
  postingId: string;
  variantId?: string | undefined;
  cv: StructuredCv;
  confirmedLines?: CvLineRef[] | undefined;
}

/** The CV versions as one file or one backup section. */
export interface CvVersionDataset {
  schemaVersion: typeof CV_VERSION_SCHEMA_VERSION;
  versions: CvVersion[];
}

const parser = fieldParser("INVALID_CV_VERSION", "CV version data");
const { invalid, objectAt, textAt, schemaVersionAt } = parser;

function wholeNumberAt(where: string, fields: Fields, name: string, min: number): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) throw invalid(`${where}.${name}`, `expected a whole number from ${min} up`);
  return value;
}

function listAt(where: string, fields: Fields, name: string): unknown[] {
  const value = fields[name];
  if (!Array.isArray(value)) throw invalid(`${where}.${name}`, "expected a list");
  return value;
}

/** A text the model wrote or the profile holds: kept as it is, also when empty. */
function freeTextAt(where: string, fields: Fields, name: string): string {
  return textAt(where, fields, name, { empty: true });
}

function parseCv(where: string, value: unknown): StructuredCv {
  const fields = objectAt(where, value, ["schemaVersion", "promptVersion", "model", "language", "headings", "contact", "sections", "usage"]);
  const language = (["de", "en"] as const).find((allowed) => allowed === fields["language"]);
  if (language === undefined) throw invalid(`${where}.language`, "expected de or en");
  const headingFields = objectAt(`${where}.headings`, fields["headings"], CV_SECTION_KINDS);
  const headings = {} as StructuredCv["headings"];
  for (const kind of CV_SECTION_KINDS) headings[kind] = freeTextAt(`${where}.headings`, headingFields, kind);
  const contact = listAt(where, fields, "contact").map((item, index) => {
    const at = `${where}.contact[${index}]`;
    const entry = objectAt(at, item, ["kind", "value"]);
    const kind = CONTACT_KINDS.find((allowed) => allowed === entry["kind"]);
    if (kind === undefined) throw invalid(`${at}.kind`, `expected one of ${CONTACT_KINDS.join(", ")}`);
    return { kind, value: freeTextAt(at, entry, "value") };
  });
  const sections = listAt(where, fields, "sections").map((item, index) => {
    const at = `${where}.sections[${index}]`;
    const section = objectAt(at, item, ["kind", "lines"]);
    const kind = CV_SECTION_KINDS.find((allowed) => allowed === section["kind"]);
    if (kind === undefined) throw invalid(`${at}.kind`, `expected one of ${CV_SECTION_KINDS.join(", ")}`);
    const lines = listAt(at, section, "lines").map((lineItem, lineIndex) => {
      const lineAt = `${at}.lines[${lineIndex}]`;
      const line = objectAt(lineAt, lineItem, ["text", "factIds"]);
      const factIds = listAt(lineAt, line, "factIds").map((id, idIndex) => {
        if (typeof id !== "string" || id.trim() === "") throw invalid(`${lineAt}.factIds[${idIndex}]`, "expected a non-empty text");
        return id;
      });
      if (factIds.length === 0) throw invalid(`${lineAt}.factIds`, "expected at least one fact id");
      return { text: freeTextAt(lineAt, line, "text"), factIds };
    });
    return { kind, lines };
  });
  let usage: StructuredCv["usage"];
  if (fields["usage"] !== undefined) {
    const at = `${where}.usage`;
    const usageFields = objectAt(at, fields["usage"], ["inputTokens", "outputTokens"]);
    usage = { inputTokens: wholeNumberAt(at, usageFields, "inputTokens", 0), outputTokens: wholeNumberAt(at, usageFields, "outputTokens", 0) };
  }
  return {
    schemaVersion: wholeNumberAt(where, fields, "schemaVersion", 1),
    promptVersion: textAt(where, fields, "promptVersion"),
    model: textAt(where, fields, "model"),
    language: language satisfies CvLanguage,
    headings,
    contact,
    sections,
    ...(usage ? { usage } : {}),
  };
}

function parseConfirmedLines(where: string, value: unknown, cv: StructuredCv): CvLineRef[] {
  if (!Array.isArray(value)) throw invalid(where, "expected a list");
  const seen = new Set<string>();
  return value.map((item, index) => {
    const at = `${where}[${index}]`;
    const fields = objectAt(at, item, ["section", "line"]);
    const section = wholeNumberAt(at, fields, "section", 0);
    const line = wholeNumberAt(at, fields, "line", 0);
    if ((cv.sections[section]?.lines.length ?? 0) <= line) throw invalid(at, "expected a line that is in the CV");
    const key = `${section}:${line}`;
    if (seen.has(key)) throw invalid(at, "the same line is confirmed twice");
    seen.add(key);
    return { section, line };
  });
}

/** A saved CV from untrusted data (a stored entry, a backup file). Throws `INVALID_CV_VERSION` with a message that names the field at fault. */
export function parseCvVersion(value: unknown, where = "cvVersion"): CvVersion {
  const fields = objectAt(where, value, ["schemaVersion", "id", "postingId", "variantId", "savedAt", "cv", "confirmedLines"]);
  schemaVersionAt(where, fields, CV_VERSION_SCHEMA_VERSION);
  const savedAt = textAt(where, fields, "savedAt");
  if (Number.isNaN(Date.parse(savedAt))) throw invalid(`${where}.savedAt`, "expected a time");
  const cv = parseCv(`${where}.cv`, fields["cv"]);
  const variantId = fields["variantId"] === undefined ? undefined : textAt(where, fields, "variantId");
  return {
    schemaVersion: CV_VERSION_SCHEMA_VERSION,
    id: textAt(where, fields, "id"),
    postingId: textAt(where, fields, "postingId"),
    ...(variantId === undefined ? {} : { variantId }),
    savedAt,
    cv,
    confirmedLines: parseConfirmedLines(`${where}.confirmedLines`, fields["confirmedLines"], cv),
  };
}

/** The CV versions from untrusted data (a backup file). Throws `INVALID_CV_VERSION`, also for an id given twice. */
export function parseCvVersionDataset(value: unknown): CvVersionDataset {
  const fields = objectAt("cvVersions", value, ["schemaVersion", "versions"]);
  schemaVersionAt("cvVersions", fields, CV_VERSION_SCHEMA_VERSION);
  const seen = new Set<string>();
  const versions = listAt("cvVersions", fields, "versions").map((item, index) => {
    const at = `cvVersions.versions[${index}]`;
    const version = parseCvVersion(item, at);
    if (seen.has(version.id)) throw invalid(at, `a second version with id ${version.id}`);
    seen.add(version.id);
    return version;
  });
  return { schemaVersion: CV_VERSION_SCHEMA_VERSION, versions };
}

/** Where the saved CVs are kept. Methods reject with a `JobRadarError` when the storage fails. */
export interface CvVersionStore {
  /** Saves the CV as a new version (checked first: an invalid one rejects with `INVALID_CV_VERSION`) and returns its id. */
  save(version: NewCvVersion): Promise<string>;
  /** The version with the id; undefined when there is none. A stored value that cannot be read rejects with `INVALID_CV_VERSION` and stays as it is. */
  get(id: string): Promise<CvVersion | undefined>;
  /** The versions made for the posting, newest first. */
  forPosting(postingId: string): Promise<CvVersion[]>;
  /** Every version: what a backup writes. */
  dataset(): Promise<CvVersionDataset>;
  /** Replaces the versions with those of `dataset`, which is checked first: an invalid one rejects with `INVALID_CV_VERSION` and nothing changes. */
  replaceDataset(dataset: CvVersionDataset): Promise<void>;
}

export interface CvVersionStoreOptions {
  /** Makes a new version id; random by default. */
  newId?: () => string;
  /** The time in milliseconds; the clock by default. */
  now?: () => number;
}

/** The CV version store on a document store; each version is one document, so that saving one never rewrites the others. */
export function cvVersionStoreOn(documents: DocumentStore, { newId = () => `cv-${globalThis.crypto.randomUUID()}`, now = Date.now }: CvVersionStoreOptions = {}): CvVersionStore {
  const documentId = (id: string) => encodeURIComponent(id);
  const read = (stored: unknown, id: string): CvVersion => {
    try {
      return parseCvVersion(stored);
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_CV_VERSION", `The stored CV version ${id} cannot be read and was left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const list = async (): Promise<CvVersion[]> => {
    const versions: CvVersion[] = [];
    for (const id of await documents.ids()) {
      const stored = await documents.get(id);
      if (stored !== undefined) versions.push(read(stored, id));
    }
    return versions;
  };
  // Writes run one after another, so two quick changes never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    save: (input) =>
      enqueue(async () => {
        const version = parseCvVersion({
          schemaVersion: CV_VERSION_SCHEMA_VERSION,
          id: newId(),
          postingId: input.postingId,
          ...(input.variantId === undefined ? {} : { variantId: input.variantId }),
          savedAt: new Date(now()).toISOString(),
          cv: input.cv,
          confirmedLines: input.confirmedLines ?? [],
        });
        if ((await documents.get(documentId(version.id))) !== undefined) throw new JobRadarError("INVALID_CV_VERSION", `A CV version with id ${version.id} exists already`);
        await documents.put(documentId(version.id), version);
        return version.id;
      }),
    async get(id) {
      const stored = await documents.get(documentId(id));
      return stored === undefined ? undefined : read(stored, id);
    },
    async forPosting(postingId) {
      // Newest first; versions saved in the same millisecond keep a stable order by id.
      return (await list()).filter((version) => version.postingId === postingId).sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));
    },
    async dataset() {
      return { schemaVersion: CV_VERSION_SCHEMA_VERSION, versions: await list() };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseCvVersionDataset(dataset);
        const keep = new Set<string>();
        for (const version of checked.versions) {
          keep.add(documentId(version.id));
          await documents.put(documentId(version.id), version);
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}

/**
 * Links the CV version to the application: the application then holds the version's id as `cvVersionId` (a link made
 * earlier is replaced). Rejects with `INVALID_CV_VERSION` when the version does not exist or was made for another posting.
 * Returns the application as stored, or undefined when there is none.
 */
export async function linkCvVersion(applications: ApplicationStore, cvVersions: CvVersionStore, applicationId: string, versionId: string): Promise<Application | undefined> {
  const version = await cvVersions.get(versionId);
  if (version === undefined) throw new JobRadarError("INVALID_CV_VERSION", `There is no CV version ${versionId}`);
  const application = await applications.get(applicationId);
  if (application === undefined) return undefined;
  if (application.snapshot.id !== version.postingId) throw new JobRadarError("INVALID_CV_VERSION", `The CV version ${versionId} was made for another posting than application ${applicationId}`);
  return applications.update(applicationId, (current) => ({ ...current, cvVersionId: versionId }));
}

/**
 * Saves a CV and links it at once when the application for its posting exists and has no CV linked yet; otherwise the
 * version stays unlinked until the application is made (`createApplicationWithCv`) or `linkCvVersion` is called. Returns the version id.
 */
export async function saveCvVersion(applications: ApplicationStore, cvVersions: CvVersionStore, version: NewCvVersion): Promise<string> {
  const id = await cvVersions.save(version);
  const application = await applications.get(version.postingId);
  if (application !== undefined && application.cvVersionId === undefined) await linkCvVersion(applications, cvVersions, application.id, id);
  return id;
}

/**
 * Creates the application like `ApplicationStore.create` and then links the newest CV version made for its posting
 * when the stored application has none: a CV made before applying is linked when the application is created. The
 * application is made even where the CV versions cannot be read; it then stays unlinked. Returns the application as stored.
 */
export async function createApplicationWithCv(applications: ApplicationStore, cvVersions: CvVersionStore, application: Application): Promise<Application> {
  const stored = await applications.create(application);
  if (stored.cvVersionId !== undefined) return stored;
  try {
    const [newest] = await cvVersions.forPosting(stored.snapshot.id);
    if (newest === undefined) return stored;
    return (await linkCvVersion(applications, cvVersions, stored.id, newest.id)) ?? stored;
  } catch (error) {
    if (error instanceof JobRadarError) return stored;
    throw error;
  }
}

/** The CV version linked to the application; undefined when none is linked or the version is gone. */
export async function cvVersionOf(cvVersions: CvVersionStore, application: Application): Promise<CvVersion | undefined> {
  return application.cvVersionId === undefined ? undefined : cvVersions.get(application.cvVersionId);
}
