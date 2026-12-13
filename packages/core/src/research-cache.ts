import { reportAiCacheHit, type AiTelemetrySink } from "./ai-telemetry.js";
import { assessRisk, LEGAL_DISPUTE_KINDS, type LegalDisputeKind, type ResearchCitation } from "./employer-risk.js";
import { today, daysBetween } from "./day.js";
import type { DocumentStore } from "./document-store.js";
import { researchRiskSignals, UNKNOWN_REASONS, type DisputeSignal, type EmployerAssessment, type EmployerSignal } from "./employer-research.js";
import { JobRadarError } from "./errors.js";
import { fieldParser, type Fields } from "./field-parser.js";
import { DISPUTE_FINDINGS, EMPLOYER_RESEARCH_PROMPT_VERSION, RESEARCHED_SIGNAL_IDS, researchLabels, type ResearchedSignalId } from "./prompts/employer-research.js";

/**
 * The version of the stored research format (the shape of `EmployerAssessment` as kept); raise it when that shape changes,
 * so that entries kept for an older one are not read. Together with `EMPLOYER_RESEARCH_PROMPT_VERSION` it decides whether
 * a stored result is still valid.
 */
export const RESEARCH_SCHEMA_VERSION = 1;

/** The days a result counts as fresh: a result researched this many days ago is still fresh, an older one is stale. */
export const RESEARCH_VALIDITY_DAYS = 30;

/**
 * The research result as it is kept: the signals with their sources and the facts about the research. The risk penalty
 * and the signals behind it are derived from the signals when read (`assessmentOf`), so a stored result cannot disagree
 * with itself; the growth signal is no part of it, as it comes from the history of the day it is shown.
 */
export type ResearchRecord = Pick<EmployerAssessment, "company" | "signals" | "disputes" | "researchedOn" | "promptVersion" | "model" | "usage">;

/** One stored result: the research of a company, found by the company's identity (`companyIdentity`), which every posting of the company shares. It is also one entry of the backup file. */
export interface StoredResearch {
  companyKey: string;
  record: ResearchRecord;
}

/** The assessment a record stands for: its signals, and the penalty of the researched ones (the growth signal is the history's of today and is added by the caller). */
export function assessmentOf(record: ResearchRecord): EmployerAssessment {
  const riskSignals = researchRiskSignals(record.signals, record.disputes);
  return { ...record, riskSignals, penalty: assessRisk(100, riskSignals).penalty };
}

/** What of an assessment is kept. */
export function recordOf({ company, signals, disputes, researchedOn, promptVersion, model, usage }: EmployerAssessment): ResearchRecord {
  return { company, signals, disputes, researchedOn, promptVersion, model, ...(usage ? { usage } : {}) };
}

/** The stored research results as one file or one backup section. */
export interface ResearchDataset {
  schemaVersion: typeof RESEARCH_SCHEMA_VERSION;
  research: StoredResearch[];
}

const parser = fieldParser("INVALID_RESEARCH", "employer research data");
const { invalid, objectAt, textAt, dayAt, schemaVersionAt } = parser;

function wholeNumberAt(where: string, fields: Fields, name: string): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw invalid(`${where}.${name}`, "expected a whole number from 0 up");
  return value;
}

function parseCitation(where: string, value: unknown): ResearchCitation {
  const fields = objectAt(where, value, ["url", "title", "quote", "retrievedOn"]);
  const url = textAt(where, fields, "url");
  try {
    const { protocol } = new URL(url);
    if (protocol !== "http:" && protocol !== "https:") throw new Error("not a web address");
  } catch {
    throw invalid(`${where}.url`, "expected a web address (http or https)");
  }
  return { url, title: textAt(where, fields, "title"), quote: textAt(where, fields, "quote"), retrievedOn: dayAt(where, fields, "retrievedOn") };
}

function parseSignal(where: string, value: unknown, expected: ResearchedSignalId): EmployerSignal {
  const fields = objectAt(where, value, ["id", "state", "reason", "finding", "citation"]);
  if (fields["id"] !== expected) throw invalid(`${where}.id`, `expected "${expected}"`);
  if (fields["state"] === "unknown") {
    const reason = UNKNOWN_REASONS.find((allowed) => allowed === fields["reason"]);
    if (reason === undefined) throw invalid(`${where}.reason`, `expected one of ${UNKNOWN_REASONS.join(", ")}`);
    if (fields["finding"] !== undefined || fields["citation"] !== undefined) throw invalid(where, "an unknown signal has no finding and no source");
    return { id: expected, state: "unknown", reason };
  }
  if (fields["state"] !== "known") throw invalid(`${where}.state`, 'expected "known" or "unknown"');
  const finding = textAt(where, fields, "finding");
  if (!researchLabels(expected).includes(finding)) throw invalid(`${where}.finding`, `expected one of ${researchLabels(expected).join(", ")}`);
  // A finding is never kept without its source.
  if (fields["reason"] !== undefined || fields["citation"] === undefined) throw invalid(`${where}.citation`, "a known signal has a source and no reason");
  return { id: expected, state: "known", finding, citation: parseCitation(`${where}.citation`, fields["citation"]) };
}

function parseDispute(where: string, value: unknown, expected: LegalDisputeKind): DisputeSignal {
  const fields = objectAt(where, value, ["kind", "state", "reason", "finding", "citation"]);
  if (fields["kind"] !== expected) throw invalid(`${where}.kind`, `expected "${expected}"`);
  if (fields["state"] === "unknown") {
    const reason = UNKNOWN_REASONS.find((allowed) => allowed === fields["reason"]);
    if (reason === undefined) throw invalid(`${where}.reason`, `expected one of ${UNKNOWN_REASONS.join(", ")}`);
    if (fields["finding"] !== undefined || fields["citation"] !== undefined) throw invalid(where, "an unknown dispute has no finding and no source");
    return { kind: expected, state: "unknown", reason };
  }
  if (fields["state"] !== "known") throw invalid(`${where}.state`, 'expected "known" or "unknown"');
  const finding = DISPUTE_FINDINGS.find((allowed) => allowed === fields["finding"]);
  if (finding === undefined) throw invalid(`${where}.finding`, `expected one of ${DISPUTE_FINDINGS.join(", ")}`);
  // A dispute is never kept without its source.
  if (fields["reason"] !== undefined || fields["citation"] === undefined) throw invalid(`${where}.citation`, "a known dispute has a source and no reason");
  return { kind: expected, state: "known", finding, citation: parseCitation(`${where}.citation`, fields["citation"]) };
}

/** The disputes of a record: one for each kind in order, or none at all for a result kept for an older prompt version, which has no disputes and is never offered. */
function parseDisputes(where: string, value: unknown): DisputeSignal[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || (value.length !== 0 && value.length !== LEGAL_DISPUTE_KINDS.length)) {
    throw invalid(where, `expected ${LEGAL_DISPUTE_KINDS.length} disputes (${LEGAL_DISPUTE_KINDS.join(", ")}) in that order, or none`);
  }
  return value.map((item, index) => parseDispute(`${where}[${index}]`, item, LEGAL_DISPUTE_KINDS[index]!));
}

/** The researched signals before the employer rating: size, funding and layoffs. */
const LEGACY_SIGNAL_COUNT = 3;

function parseRecord(where: string, value: unknown): ResearchRecord {
  const fields = objectAt(where, value, ["company", "signals", "disputes", "researchedOn", "promptVersion", "model", "usage"]);
  const list = fields["signals"];
  // A result kept for an older prompt version has fewer signals (no rating before `employer-research@3`); it is never offered.
  if (!Array.isArray(list) || (list.length !== RESEARCHED_SIGNAL_IDS.length && list.length !== LEGACY_SIGNAL_COUNT)) {
    throw invalid(`${where}.signals`, `expected ${RESEARCHED_SIGNAL_IDS.length} signals (${RESEARCHED_SIGNAL_IDS.join(", ")}) in that order`);
  }
  const signals = RESEARCHED_SIGNAL_IDS.slice(0, list.length).map((id, index) => parseSignal(`${where}.signals[${index}]`, list[index], id));
  let usage: ResearchRecord["usage"];
  if (fields["usage"] !== undefined) {
    const at = `${where}.usage`;
    const usageFields = objectAt(at, fields["usage"], ["inputTokens", "outputTokens"]);
    usage = { inputTokens: wholeNumberAt(at, usageFields, "inputTokens"), outputTokens: wholeNumberAt(at, usageFields, "outputTokens") };
  }
  return {
    company: textAt(where, fields, "company"),
    signals,
    disputes: parseDisputes(`${where}.disputes`, fields["disputes"]),
    researchedOn: dayAt(where, fields, "researchedOn"),
    promptVersion: textAt(where, fields, "promptVersion"),
    model: textAt(where, fields, "model"),
    ...(usage ? { usage } : {}),
  };
}

function parseStored(where: string, value: unknown): StoredResearch {
  const fields = objectAt(where, value, ["companyKey", "record"]);
  return { companyKey: textAt(where, fields, "companyKey"), record: parseRecord(`${where}.record`, fields["record"]) };
}

/** The stored research results from untrusted data (a backup file). Throws `INVALID_RESEARCH` that names the field at fault, also for a company given twice. */
export function parseResearchDataset(value: unknown): ResearchDataset {
  const fields = objectAt("research", value, ["schemaVersion", "research"]);
  schemaVersionAt("research", fields, RESEARCH_SCHEMA_VERSION);
  const list = fields["research"];
  if (!Array.isArray(list)) throw invalid("research.research", "expected a list");
  const seen = new Set<string>();
  const research = list.map((item, index) => {
    const at = `research.research[${index}]`;
    const stored = parseStored(at, item);
    if (seen.has(stored.companyKey)) throw invalid(at, "a second result for the same company");
    seen.add(stored.companyKey);
    return stored;
  });
  return { schemaVersion: RESEARCH_SCHEMA_VERSION, research };
}

/**
 * Where finished employer research is kept, one result per company, so that every posting of the company shows it without
 * a call. Rejects with a `JobRadarError` when the storage fails. A stored value that cannot be read, or that was kept for
 * another format version, counts as none.
 */
export interface ResearchStore {
  /** The result stored for the company, whatever its age and prompt version (`cachedResearch` judges those), or undefined when there is none. */
  get(companyKey: string): Promise<ResearchRecord | undefined>;
  /** Stores the result for the company; an earlier one of the company is replaced. Rejects with `INVALID_RESEARCH` for a result that is not a research result (`recordOf` makes one of an assessment). */
  put(entry: StoredResearch): Promise<void>;
  /** Every stored result: what a backup writes. A stored value that cannot be read is left out. */
  dataset(): Promise<ResearchDataset>;
  /** Replaces the stored results with those of `dataset`, which is checked first: an invalid one rejects with `INVALID_RESEARCH` and nothing changes. */
  replaceDataset(dataset: ResearchDataset): Promise<void>;
}

/** The research store on a document store; each company is one document under its identity, so that storing one never rewrites the others. */
export function researchStoreOn(documents: DocumentStore): ResearchStore {
  const documentId = (companyKey: string) => encodeURIComponent(companyKey);
  const documentOf = (entry: StoredResearch) => ({ schemaVersion: RESEARCH_SCHEMA_VERSION, companyKey: entry.companyKey, record: entry.record });
  /** The entry a document holds, or undefined when it holds no valid entry of the current format or one for another company. */
  const read = (stored: unknown, id: string): StoredResearch | undefined => {
    if (!parser.isRecord(stored) || stored["schemaVersion"] !== RESEARCH_SCHEMA_VERSION) return undefined;
    try {
      const entry = parseStored("research", { companyKey: stored["companyKey"], record: stored["record"] });
      return documentId(entry.companyKey) === id ? entry : undefined;
    } catch (error) {
      if (error instanceof JobRadarError && error.code === "INVALID_RESEARCH") return undefined;
      throw error;
    }
  };
  // Writes run one after another, so two quick changes never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    async get(companyKey) {
      const id = documentId(companyKey);
      const stored = await documents.get(id);
      return stored === undefined ? undefined : read(stored, id)?.record;
    },
    put: (entry) =>
      enqueue(async () => {
        const valid = parseStored("research", entry);
        await documents.put(documentId(valid.companyKey), documentOf(valid));
      }),
    async dataset() {
      const research: StoredResearch[] = [];
      for (const id of await documents.ids()) {
        const stored = await documents.get(id);
        const entry = stored === undefined ? undefined : read(stored, id);
        if (entry) research.push(entry);
      }
      return { schemaVersion: RESEARCH_SCHEMA_VERSION, research };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const valid = parseResearchDataset(dataset);
        const keep = new Set<string>();
        for (const entry of valid.research) {
          keep.add(documentId(entry.companyKey));
          await documents.put(documentId(entry.companyKey), documentOf(entry));
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}

/** How old a result is: `fresh` up to `RESEARCH_VALIDITY_DAYS` days, `stale` beyond. */
export type ResearchFreshness = "fresh" | "stale";

/** A stored result with its age on the day it is asked for. */
export interface CachedResearch {
  /** The result with the penalty of its researched signals; no growth signal. */
  assessment: EmployerAssessment;
  freshness: ResearchFreshness;
  /** The whole days from the day of the research to today; negative when the result is dated in the future. */
  ageDays: number;
}

/**
 * The age of a result researched on `researchedOn` (`YYYY-MM-DD`) at `now` (milliseconds): a result of exactly
 * `RESEARCH_VALIDITY_DAYS` days is still fresh, an older one is stale. A result dated after today (a clock set back, a
 * hand-edited file) is stale too, as nothing says how old it is.
 */
export function researchFreshness(researchedOn: string, now: number): { freshness: ResearchFreshness; ageDays: number } {
  const ageDays = daysBetween(researchedOn, today(now));
  return { freshness: ageDays >= 0 && ageDays <= RESEARCH_VALIDITY_DAYS ? "fresh" : "stale", ageDays };
}

/**
 * The research of a company kept earlier, or undefined when there is none, when it was made with another prompt version
 * (`EMPLOYER_RESEARCH_PROMPT_VERSION`) or stored in another format, or when the store cannot be read. A stale result is
 * returned as such, so that the caller offers a new research and neither reuses it silently nor deletes it. Makes no
 * provider call. With `telemetry`, a fresh result that is returned is reported as a cache hit with zero cost (task
 * `research`, one record for the research it saves); a stale one is not, as it is shown but not used.
 */
export async function cachedResearch(store: ResearchStore, companyKey: string, now: number, telemetry?: { sink: AiTelemetrySink; provider: string }): Promise<CachedResearch | undefined> {
  let record: ResearchRecord | undefined;
  try {
    record = await store.get(companyKey);
  } catch {
    return undefined;
  }
  if (record === undefined || record.promptVersion !== EMPLOYER_RESEARCH_PROMPT_VERSION || record.disputes.length === 0 || record.signals.length !== RESEARCHED_SIGNAL_IDS.length) return undefined;
  const age = researchFreshness(record.researchedOn, now);
  if (telemetry && age.freshness === "fresh") {
    reportAiCacheHit(telemetry.sink, { provider: telemetry.provider, operation: "webSearch", model: record.model, task: "research", promptVersion: record.promptVersion });
  }
  return { assessment: assessmentOf(record), ...age };
}

/** Keeps a finished research for the company, replacing an earlier one. Resolves with whether it could be stored: a store that fails keeps the result with the caller, and the next visit asks again. */
export async function rememberResearch(store: ResearchStore, companyKey: string, assessment: EmployerAssessment): Promise<boolean> {
  try {
    await store.put({ companyKey, record: recordOf(assessment) });
    return true;
  } catch {
    return false;
  }
}
