import type { AnswerSentence, ApplicationAnswer } from "./application-answer.js";
import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import type { EvidenceProblem, StatementStatus } from "./evidence-support.js";
import type { JudgeReport, JudgeSkipReason } from "./explanation-judge.js";
import { fieldParser, type Fields } from "./field-parser.js";
import { MAX_QUESTION_CHARS } from "./prompts/application-answer.js";

/** The version of the stored answer format; raised when the format changes so that older readers refuse newer data. */
export const APPLICATION_ANSWER_STORE_SCHEMA_VERSION = 1;

/** One saved state of an answer: the checked draft or a later edit of it. */
export interface AnswerVersion {
  /** When this version was saved, as an ISO timestamp in UTC (`2026-12-12T12:00:00.000Z`). */
  savedAt: string;
  /** False for the draft as the model made it and the evidence check marked it, true for a version the user edited. */
  edited: boolean;
  /** The sentences with their fact references and marks, and the prompt version and model the draft came from. */
  answer: ApplicationAnswer;
}

/** An answer to one application question, linked to an application, with every version it has had. */
export interface StoredApplicationAnswer {
  schemaVersion: typeof APPLICATION_ANSWER_STORE_SCHEMA_VERSION;
  id: string;
  /** The id of the application the answer belongs to. */
  applicationId: string;
  /** The pasted form question. */
  question: string;
  /** At least one version, the first one saved first; the last is the current answer. */
  versions: AnswerVersion[];
}

/** The stored answers as one file or one backup section. */
export interface ApplicationAnswerDataset {
  schemaVersion: typeof APPLICATION_ANSWER_STORE_SCHEMA_VERSION;
  answers: StoredApplicationAnswer[];
}

const parser = fieldParser("INVALID_ANSWER", "application answer data");
const { invalid, objectAt, textAt, schemaVersionAt } = parser;

const STATUSES: readonly StatementStatus[] = ["supported", "similar", "unsupported", "unchecked"];
const PROBLEMS: readonly EvidenceProblem[] = ["quote-not-in-posting", "fact-not-in-profile", "quote-not-similar", "quote-not-supporting"];
const JUDGE_SKIP_REASONS: readonly JudgeSkipReason[] = ["off", "not-calibrated", "over-limit"];
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function wholeNumberAt(where: string, fields: Fields, name: string, min: number): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) throw invalid(`${where}.${name}`, `expected a whole number from ${min} up`);
  return value;
}

function textListAt(where: string, fields: Fields, name: string): string[] {
  const value = fields[name];
  if (!Array.isArray(value)) throw invalid(`${where}.${name}`, "expected a list");
  return value.map((item, index) => {
    if (typeof item !== "string") throw invalid(`${where}.${name}[${index}]`, "expected a text");
    return item;
  });
}

function parseSentence(where: string, value: unknown): AnswerSentence {
  const fields = objectAt(where, value, ["text", "factIds", "factTexts", "status", "problems", "note"]);
  const status = STATUSES.find((allowed) => allowed === fields["status"]);
  if (status === undefined) throw invalid(`${where}.status`, `expected one of ${STATUSES.join(", ")}`);
  const problems = textListAt(where, fields, "problems").map((item, index) => {
    const problem = PROBLEMS.find((allowed) => allowed === item);
    if (problem === undefined) throw invalid(`${where}.problems[${index}]`, `expected one of ${PROBLEMS.join(", ")}`);
    return problem;
  });
  if ((status === "unsupported") !== (problems.length > 0)) throw invalid(`${where}.problems`, 'expected a problem exactly when the status is "unsupported"');
  const note = fields["note"];
  if (note !== undefined && note !== "not-fully-checked") throw invalid(`${where}.note`, 'expected "not-fully-checked"');
  return {
    text: textAt(where, fields, "text"),
    factIds: textListAt(where, fields, "factIds"),
    factTexts: textListAt(where, fields, "factTexts"),
    status,
    problems,
    ...(note === undefined ? {} : { note }),
  };
}

function parseJudge(where: string, value: unknown): JudgeReport {
  const fields = objectAt(where, value, ["outcome", "reason", "model", "code"]);
  const { outcome } = fields;
  if (outcome === "skipped") {
    const reason = JUDGE_SKIP_REASONS.find((allowed) => allowed === fields["reason"]);
    if (reason === undefined) throw invalid(`${where}.reason`, `expected one of ${JUDGE_SKIP_REASONS.join(", ")}`);
    return { outcome, reason };
  }
  if (outcome === "judged") return { outcome, model: textAt(where, fields, "model") };
  if (outcome === "failed") return { outcome, model: textAt(where, fields, "model"), code: textAt(where, fields, "code") };
  throw invalid(`${where}.outcome`, "expected skipped, judged or failed");
}

function parseAnswer(where: string, value: unknown): ApplicationAnswer {
  const fields = objectAt(where, value, ["language", "sentences", "promptVersion", "schemaVersion", "model", "usage", "judge"]);
  const { language } = fields;
  if (language !== "de" && language !== "en") throw invalid(`${where}.language`, "expected de or en");
  const sentences = fields["sentences"];
  if (!Array.isArray(sentences) || sentences.length === 0) throw invalid(`${where}.sentences`, "expected a list with at least one sentence");
  let usage: ApplicationAnswer["usage"];
  if (fields["usage"] !== undefined) {
    const at = `${where}.usage`;
    const usageFields = objectAt(at, fields["usage"], ["inputTokens", "outputTokens"]);
    usage = { inputTokens: wholeNumberAt(at, usageFields, "inputTokens", 0), outputTokens: wholeNumberAt(at, usageFields, "outputTokens", 0) };
  }
  return {
    language,
    sentences: sentences.map((sentence, index) => parseSentence(`${where}.sentences[${index}]`, sentence)),
    promptVersion: textAt(where, fields, "promptVersion"),
    schemaVersion: wholeNumberAt(where, fields, "schemaVersion", 1),
    model: textAt(where, fields, "model"),
    ...(usage ? { usage } : {}),
    ...(fields["judge"] === undefined ? {} : { judge: parseJudge(`${where}.judge`, fields["judge"]) }),
  };
}

function timestampAt(where: string, fields: Fields, name: string): string {
  const value = textAt(where, fields, name);
  if (!TIMESTAMP.test(value) || Number.isNaN(Date.parse(value))) throw invalid(`${where}.${name}`, "expected a UTC timestamp like 2026-12-12T12:00:00.000Z");
  return value;
}

function parseVersion(where: string, value: unknown): AnswerVersion {
  const fields = objectAt(where, value, ["savedAt", "edited", "answer"]);
  const { edited } = fields;
  if (typeof edited !== "boolean") throw invalid(`${where}.edited`, "expected true or false");
  return { savedAt: timestampAt(where, fields, "savedAt"), edited, answer: parseAnswer(`${where}.answer`, fields["answer"]) };
}

/** A stored answer from untrusted data. Throws `INVALID_ANSWER` with a message that names the field at fault. */
export function parseStoredApplicationAnswer(value: unknown, where = "answer"): StoredApplicationAnswer {
  const fields = objectAt(where, value, ["schemaVersion", "id", "applicationId", "question", "versions"]);
  schemaVersionAt(where, fields, APPLICATION_ANSWER_STORE_SCHEMA_VERSION);
  const question = textAt(where, fields, "question");
  if (question.length > MAX_QUESTION_CHARS) throw invalid(`${where}.question`, `expected at most ${MAX_QUESTION_CHARS} characters`);
  const versions = fields["versions"];
  if (!Array.isArray(versions) || versions.length === 0) throw invalid(`${where}.versions`, "expected a list with at least one version");
  const parsed = versions.map((version, index) => parseVersion(`${where}.versions[${index}]`, version));
  if (parsed[0]?.edited) throw invalid(`${where}.versions[0].edited`, "expected the first version to be the draft, not an edit");
  return { schemaVersion: APPLICATION_ANSWER_STORE_SCHEMA_VERSION, id: textAt(where, fields, "id"), applicationId: textAt(where, fields, "applicationId"), question, versions: parsed };
}

/** The stored answers from untrusted data (a backup file). Throws `INVALID_ANSWER` that names the field at fault, also for an id given twice. */
export function parseApplicationAnswerDataset(value: unknown): ApplicationAnswerDataset {
  const fields = objectAt("answers", value, ["schemaVersion", "answers"]);
  schemaVersionAt("answers", fields, APPLICATION_ANSWER_STORE_SCHEMA_VERSION);
  const { answers } = fields;
  if (!Array.isArray(answers)) throw invalid("answers.answers", "expected a list");
  const seen = new Set<string>();
  const parsed = answers.map((item, index) => {
    const answer = parseStoredApplicationAnswer(item, `answers.answers[${index}]`);
    if (seen.has(answer.id)) throw invalid(`answers.answers[${index}]`, `a second answer with id ${answer.id}`);
    seen.add(answer.id);
    return answer;
  });
  return { schemaVersion: APPLICATION_ANSWER_STORE_SCHEMA_VERSION, answers: parsed };
}

/** What `save` needs: a new answer for an application. */
export interface NewApplicationAnswer {
  /** The id of the new answer; the caller makes it, so the core stays free of randomness. */
  id: string;
  applicationId: string;
  question: string;
  /** The checked draft from `answerApplicationQuestion`. */
  answer: ApplicationAnswer;
  /** The time of saving, an ISO timestamp in UTC. */
  savedAt: string;
}

/**
 * Where the answers to application questions are kept, each linked to its application and with every version it has
 * had. Rejects with a `JobRadarError` when the storage fails.
 */
export interface ApplicationAnswerStore {
  /** Stores a new answer with the draft as its first version. Fails with `INVALID_ANSWER` for an invalid answer or an id that is already stored (the stored one stays). */
  save(input: NewApplicationAnswer): Promise<StoredApplicationAnswer>;
  /** The answer with the id; undefined when there is none. A stored value that cannot be read rejects with `INVALID_ANSWER` and stays as it is. */
  get(id: string): Promise<StoredApplicationAnswer | undefined>;
  /** The answers of one application, the oldest first. Rejects like `get`. */
  listFor(applicationId: string): Promise<StoredApplicationAnswer[]>;
  /** Adds an edited answer as the newest version and keeps every earlier one; undefined when there is no answer with the id. The edited answer is checked like a stored one (`INVALID_ANSWER`). */
  edit(id: string, answer: ApplicationAnswer, savedAt: string): Promise<StoredApplicationAnswer | undefined>;
  /** Removes the answer with all its versions; does nothing when there is none. */
  remove(id: string): Promise<void>;
  /** Every stored answer: what a backup writes. Rejects like `get`. */
  dataset(): Promise<ApplicationAnswerDataset>;
  /** Replaces the stored answers with those of `dataset`, which is checked first: an invalid one rejects with `INVALID_ANSWER` and nothing changes. The new answers are written before the others are removed. */
  replaceDataset(dataset: ApplicationAnswerDataset): Promise<void>;
}

/** The answer store on a document store; each answer is one document, so that changing one never rewrites the others. */
export function applicationAnswerStoreOn(documents: DocumentStore): ApplicationAnswerStore {
  const documentId = (id: string) => encodeURIComponent(id);
  const read = (stored: unknown, id: string): StoredApplicationAnswer => {
    try {
      return parseStoredApplicationAnswer(stored);
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_ANSWER", `The stored answer ${id} cannot be read and was left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const list = async (): Promise<StoredApplicationAnswer[]> => {
    const answers: StoredApplicationAnswer[] = [];
    for (const id of await documents.ids()) {
      const stored = await documents.get(id);
      if (stored !== undefined) answers.push(read(stored, id));
    }
    return answers;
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
        const answer = parseStoredApplicationAnswer({
          schemaVersion: APPLICATION_ANSWER_STORE_SCHEMA_VERSION,
          id: input.id,
          applicationId: input.applicationId,
          question: input.question,
          versions: [{ savedAt: input.savedAt, edited: false, answer: input.answer }],
        });
        const id = documentId(answer.id);
        if ((await documents.get(id)) !== undefined) throw invalid("answer.id", `an answer with id ${answer.id} is already stored`);
        await documents.put(id, answer);
        return answer;
      }),
    async get(id) {
      const stored = await documents.get(documentId(id));
      return stored === undefined ? undefined : read(stored, id);
    },
    async listFor(applicationId) {
      const answers = (await list()).filter((answer) => answer.applicationId === applicationId);
      return answers.sort((a, b) => (a.versions[0]?.savedAt ?? "").localeCompare(b.versions[0]?.savedAt ?? "") || a.id.localeCompare(b.id));
    },
    edit: (id, answer, savedAt) =>
      enqueue(async () => {
        const stored = await documents.get(documentId(id));
        if (stored === undefined) return undefined;
        const current = read(stored, id);
        const next = parseStoredApplicationAnswer({ ...current, versions: [...current.versions, { savedAt, edited: true, answer }] });
        await documents.put(documentId(id), next);
        return next;
      }),
    remove: (id) => enqueue(() => documents.remove(documentId(id))),
    async dataset() {
      return { schemaVersion: APPLICATION_ANSWER_STORE_SCHEMA_VERSION, answers: await list() };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseApplicationAnswerDataset(dataset);
        const keep = new Set<string>();
        for (const answer of checked.answers) {
          const id = documentId(answer.id);
          keep.add(id);
          await documents.put(id, answer);
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}
