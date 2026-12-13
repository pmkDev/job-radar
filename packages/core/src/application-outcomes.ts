import { applicationDisplayStatus, isNoAnswerPeriod } from "./application-timeline.js";
import type { Application } from "./applications.js";
import { isDay } from "./day.js";
import { JobRadarError } from "./errors.js";
import { fieldParser } from "./field-parser.js";
import { parsePostingSnapshot, type PostingSnapshot } from "./posting-snapshot.js";

/** The version of the outcome dataset format; raised when the format changes so that older readers refuse newer data. */
export const OUTCOME_SCHEMA_VERSION = 1;

/**
 * What became of an application, as far as it has settled: the best step it reached. An offer beats an invitation (or
 * an interview), which beats a rejection; a rejection after an invitation stays "invited", because the posting led to
 * an invitation. "no-answer" is the derived state of the application log (silence beyond the period, no invitation).
 */
export const OUTCOME_CLASSES = ["offer", "invited", "rejected", "no-answer"] as const;

export type OutcomeClass = (typeof OUTCOME_CLASSES)[number];

/** The classes that count as a success of the matching: the application got further than a mail. */
export const POSITIVE_OUTCOMES: readonly OutcomeClass[] = ["offer", "invited"];

/** The outcome of an application, or "pending" while it has not settled (the period of silence has not passed and nothing decisive happened). */
export type ApplicationOutcome = OutcomeClass | "pending";

/**
 * One finished application for the evaluation: the role variant, the outcome and the frozen posting. Nothing of the
 * user's notes, dates, CV link or mails: the file is meant to be read by the evaluation runner and by nobody else.
 */
export interface OutcomeEntry {
  variantId: string;
  outcome: OutcomeClass;
  snapshot: PostingSnapshot;
}

/** The outcomes of a history as one file: the format the evaluation runner reads. */
export interface OutcomeDataset {
  schemaVersion: typeof OUTCOME_SCHEMA_VERSION;
  outcomes: OutcomeEntry[];
}

/**
 * The outcome of `application` on the day `today` (`YYYY-MM-DD`) with the no-answer period `periodDays`. Throws
 * `INVALID_CONFIG` for a period that is not a positive whole number.
 */
export function applicationOutcome(application: Application, today: string, periodDays: number): ApplicationOutcome {
  const kinds = application.events.map(({ kind }) => kind);
  if (kinds.includes("offer")) return "offer";
  if (kinds.includes("invitation") || kinds.includes("interview")) return "invited";
  if (kinds.includes("rejection")) return "rejected";
  return applicationDisplayStatus(application, today, periodDays) === "no-answer" ? "no-answer" : "pending";
}

/** How many applications `exportOutcomes` left out, and why. */
export interface OutcomeExclusions {
  /** Not settled yet. */
  pending: number;
  /** Made without a role variant, so no ranking can be measured for them. */
  withoutVariant: number;
  /** A second application for the same posting and variant; the latest is kept. */
  duplicate: number;
}

const byLatestApplication = (a: Application, b: Application): number => (a.appliedOn < b.appliedOn ? 1 : a.appliedOn > b.appliedOn ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byVariantAndPosting = (a: OutcomeEntry, b: OutcomeEntry): number =>
  a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : a.snapshot.id < b.snapshot.id ? -1 : a.snapshot.id > b.snapshot.id ? 1 : 0;

/**
 * The outcome dataset of a history on the day `today`, and what was left out. Pending applications and applications
 * without a variant are left out; of several applications for one posting and variant the latest is kept. The order
 * does not depend on the order of `applications`. Throws `INVALID_CONFIG` for a `today` that is no day or a period that
 * is not a positive whole number.
 */
export function exportOutcomes(applications: readonly Application[], today: string, periodDays: number): { dataset: OutcomeDataset; excluded: OutcomeExclusions } {
  if (!isDay(today)) throw new JobRadarError("INVALID_CONFIG", `The day of the export must be a day as YYYY-MM-DD, not "${today}".`);
  if (!isNoAnswerPeriod(periodDays)) throw new JobRadarError("INVALID_CONFIG", `The no-answer period must be a positive whole number of days, not ${String(periodDays)}.`);
  const excluded: OutcomeExclusions = { pending: 0, withoutVariant: 0, duplicate: 0 };
  const kept = new Map<string, OutcomeEntry>();
  for (const application of [...applications].sort(byLatestApplication)) {
    const outcome = applicationOutcome(application, today, periodDays);
    if (outcome === "pending") {
      excluded.pending += 1;
    } else if (application.variantId === undefined) {
      excluded.withoutVariant += 1;
    } else {
      const key = JSON.stringify([application.variantId, application.snapshot.id]);
      if (kept.has(key)) excluded.duplicate += 1;
      else kept.set(key, { variantId: application.variantId, outcome, snapshot: application.snapshot });
    }
  }
  return { dataset: { schemaVersion: OUTCOME_SCHEMA_VERSION, outcomes: [...kept.values()].sort(byVariantAndPosting) }, excluded };
}

const parser = fieldParser("INVALID_APPLICATION", "outcome data");
const { invalid, objectAt, textAt, schemaVersionAt } = parser;

function parseOutcomeEntry(value: unknown, where: string): OutcomeEntry {
  const fields = objectAt(where, value, ["variantId", "outcome", "snapshot"]);
  const outcome = OUTCOME_CLASSES.find((allowed) => allowed === fields["outcome"]);
  if (outcome === undefined) throw invalid(`${where}.outcome`, `expected one of ${OUTCOME_CLASSES.join(", ")}`);
  return { variantId: textAt(where, fields, "variantId"), outcome, snapshot: parsePostingSnapshot(parser, `${where}.snapshot`, fields["snapshot"]) };
}

/** An outcome dataset from untrusted data. Throws `INVALID_APPLICATION` with a message that names the field at fault, also for two entries of one posting and variant. */
export function parseOutcomeDataset(value: unknown): OutcomeDataset {
  const fields = objectAt("dataset", value, ["schemaVersion", "outcomes"]);
  schemaVersionAt("dataset", fields, OUTCOME_SCHEMA_VERSION);
  const { outcomes } = fields;
  if (!Array.isArray(outcomes)) throw invalid("dataset.outcomes", "expected a list");
  const seen = new Set<string>();
  const parsed = outcomes.map((item, index) => {
    const entry = parseOutcomeEntry(item, `dataset.outcomes[${index}]`);
    const key = JSON.stringify([entry.variantId, entry.snapshot.id]);
    if (seen.has(key)) throw invalid(`dataset.outcomes[${index}]`, `a second entry of posting ${entry.snapshot.id} for variant ${entry.variantId}`);
    seen.add(key);
    return entry;
  });
  return { schemaVersion: OUTCOME_SCHEMA_VERSION, outcomes: parsed };
}

/** An outcome dataset from the text of a file. Throws `INVALID_APPLICATION` for text that is no JSON and for everything `parseOutcomeDataset` refuses. */
export function parseOutcomeDatasetText(text: string): OutcomeDataset {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("dataset", "the file is not valid JSON");
  }
  return parseOutcomeDataset(value);
}

/** The text of an outcome dataset file. Checks the dataset first, so that no invalid file is written. */
export function serializeOutcomeDataset(dataset: OutcomeDataset): string {
  return `${JSON.stringify(parseOutcomeDataset(dataset), null, 2)}\n`;
}
