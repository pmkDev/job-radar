import { companyIdentity } from "./company-identity.js";
import { isDay } from "./day.js";
import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import type { JobSummary } from "./posting.js";
import type { RunResult } from "./runner.js";

/** The version of the open-position history format; raised when the format changes so that older readers refuse newer data. */
export const OPEN_POSITIONS_SCHEMA_VERSION = 1;

/** How long the history is kept: an observation older than this many months is dropped. */
export const OPEN_POSITIONS_RETENTION_MONTHS = 24;

/** The fewest observations the trend needs; with fewer it says "not enough data". */
export const MIN_TREND_OBSERVATIONS = 3;

/** The shortest span, in days from the first to the last observation, the trend needs; over a shorter one it says "not enough data". */
export const MIN_TREND_SPAN_DAYS = 14;

/** The trend looks this many days back from the latest observation: it compares with the last observation on or before that day, or with the first one when there is none. */
export const TREND_LOOKBACK_DAYS = 28;

/** A latest observation older than this many days before `today` is too old to say how many positions are open now; the trend says "not enough data". */
export const TREND_MAX_AGE_DAYS = 30;

/** The number of open positions at or below which a change counts as no change, and the share of the earlier number that does: the trend is stable within the larger of the two. */
export const STABLE_CHANGE = { positions: 1, share: 0.1 } as const;

/** How many positions one company board had open on one day. */
export interface OpenPositionEntry {
  /** `YYYY-MM-DD`. */
  day: string;
  /** Zero or more; a whole number. */
  open: number;
}

/** What one run observed for one company: its `companyIdentity` and the number of positions it has open. */
export interface OpenPositionCount {
  company: string;
  open: number;
}

/** The history of every company, as the backup file holds it: no names beyond the company identities, no keys. */
export interface OpenPositionDataset {
  schemaVersion: typeof OPEN_POSITIONS_SCHEMA_VERSION;
  companies: { company: string; entries: OpenPositionEntry[] }[];
}

/**
 * The company a posting's history belongs to: its `companyIdentity`, or undefined when the posting names no company and no
 * board, so that its identity is the posting itself and a history would hold one posting only.
 */
export function openPositionsKey(posting: Pick<JobSummary, "id" | "source" | "company" | "board">): string | undefined {
  const identity = companyIdentity(posting);
  return identity.startsWith("posting:") ? undefined : identity;
}

/**
 * The positions the run saw open per company board, to record. Only a board source whose answer is the whole listing counts: it
 * answered fully (state `ok`), hit no page limit and had no item the plugin could not read. The count is the source's own
 * (`SourceStatus.openPositions`, before the age, region and role filters), so a view filter such as the default region never keeps a
 * complete board from recording. A company a complete source lists no job for counts zero, so that the trend shows the drop, unless
 * a source that did not answer fully listed it. A failed, partial, skipped or limited source gives no count, so a zero is never recorded from a
 * source that did not answer. Aggregators list a search, not a company's board, and count for nothing. The counts of one company
 * across several complete sources add up.
 */
export function openPositionCounts(result: Pick<RunResult, "sources">): OpenPositionCount[] {
  const counts = new Map<string, number>();
  const unsure = new Set<string>();
  for (const { kind, state, note, dropped, openPositions } of result.sources) {
    if (kind !== "board" || !openPositions) continue;
    if (state === "ok" && note === undefined && dropped === 0) {
      for (const { company, open } of openPositions) counts.set(company, (counts.get(company) ?? 0) + open);
    } else {
      for (const { company, open } of openPositions) if (open > 0) unsure.add(company);
    }
  }
  return [...counts].filter(([company, open]) => open > 0 || !unsure.has(company)).map(([company, open]) => ({ company, open }));
}

const DAY_MS = 86_400_000;

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / DAY_MS;
}

/** The first day that is still kept on `today`: the same date `OPEN_POSITIONS_RETENTION_MONTHS` months earlier (the last day of the month where that month is shorter). */
function oldestKeptDay(today: string): string {
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  const target = year * 12 + (month - 1) - OPEN_POSITIONS_RETENTION_MONTHS;
  const targetYear = Math.floor(target / 12);
  const targetMonth = target % 12;
  const lastDate = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(targetYear, 4)}-${pad(targetMonth + 1)}-${pad(Math.min(date, lastDate))}`;
}

/** The entries from the oldest day still kept on `today` on, in ascending order of day. */
export function pruneOpenPositions(entries: readonly OpenPositionEntry[], today: string): OpenPositionEntry[] {
  const oldest = oldestKeptDay(today);
  return entries.filter(({ day }) => day >= oldest).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * The entries with `open` recorded for `day`: an entry of the same day is replaced, never added to, and entries older than the
 * retention are dropped. In ascending order of day.
 */
export function recordOpenPositions(entries: readonly OpenPositionEntry[], open: number, day: string): OpenPositionEntry[] {
  return pruneOpenPositions([...entries.filter((entry) => entry.day !== day), { day, open }], day);
}

/**
 * How the open positions of a company moved. `growing`, `stable` and `shrinking` compare the latest count (`open`) with the one
 * `daysEarlier` days before it (`earlier`).
 */
export type OpenPositionTrend =
  | { kind: "not-enough-data" }
  | { kind: "growing" | "stable" | "shrinking"; open: number; earlier: number; daysEarlier: number };

/**
 * The trend of a company's open positions, a pure function of its history and the day. It needs at least
 * `MIN_TREND_OBSERVATIONS` observations spanning at least `MIN_TREND_SPAN_DAYS` days, the latest of them at most
 * `TREND_MAX_AGE_DAYS` days before `today`; otherwise it says `not-enough-data`. It compares the latest count with that of the last
 * observation `TREND_LOOKBACK_DAYS` days before the latest one or earlier (the first observation when there is none). The count is
 * `stable` when it moved by no more than the larger of `STABLE_CHANGE.positions` and `STABLE_CHANGE.share` of the earlier count,
 * else `growing` or `shrinking`.
 */
export function openPositionTrend(entries: readonly OpenPositionEntry[], today: string): OpenPositionTrend {
  const sorted = [...entries].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const first = sorted[0];
  const latest = sorted[sorted.length - 1];
  if (!first || !latest || sorted.length < MIN_TREND_OBSERVATIONS) return { kind: "not-enough-data" };
  if (dayNumber(latest.day) - dayNumber(first.day) < MIN_TREND_SPAN_DAYS) return { kind: "not-enough-data" };
  if (dayNumber(today) - dayNumber(latest.day) > TREND_MAX_AGE_DAYS) return { kind: "not-enough-data" };
  const cutoff = dayNumber(latest.day) - TREND_LOOKBACK_DAYS;
  const earlier = sorted.filter(({ day }) => dayNumber(day) <= cutoff).pop() ?? first;
  const change = latest.open - earlier.open;
  const stable = Math.abs(change) <= Math.max(STABLE_CHANGE.positions, earlier.open * STABLE_CHANGE.share);
  return {
    kind: stable ? "stable" : change > 0 ? "growing" : "shrinking",
    open: latest.open,
    earlier: earlier.open,
    daysEarlier: dayNumber(latest.day) - dayNumber(earlier.day),
  };
}

function invalid(where: string, detail: string): JobRadarError {
  return new JobRadarError("INVALID_HISTORY", `Invalid open-position history: ${where}: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordAt(where: string, value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) throw invalid(where, "expected an object");
  for (const field of Object.keys(value)) if (!allowed.includes(field)) throw invalid(where, `unknown field "${field}"`);
  return value;
}

function parseEntries(where: string, value: unknown): OpenPositionEntry[] {
  if (!Array.isArray(value)) throw invalid(where, "expected a list");
  const days = new Set<string>();
  const entries = value.map((item, index): OpenPositionEntry => {
    const at = `${where}[${index}]`;
    const fields = recordAt(at, item, ["day", "open"]);
    const { day, open } = fields;
    if (!isDay(day)) throw invalid(`${at}.day`, "expected a day as YYYY-MM-DD");
    if (typeof open !== "number" || !Number.isInteger(open) || open < 0) throw invalid(`${at}.open`, "expected a whole number of zero or more");
    if (days.has(day)) throw invalid(at, `a second entry for ${day}`);
    days.add(day);
    return { day, open };
  });
  return entries.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

function readSchemaVersion(where: string, fields: Record<string, unknown>): void {
  const version = fields["schemaVersion"];
  if (typeof version === "number" && version > OPEN_POSITIONS_SCHEMA_VERSION) {
    throw invalid(where, `written by a newer version of job-radar (schema version ${version}; this one reads up to ${OPEN_POSITIONS_SCHEMA_VERSION}): update the app`);
  }
  if (version !== OPEN_POSITIONS_SCHEMA_VERSION) throw invalid(`${where}.schemaVersion`, `expected ${OPEN_POSITIONS_SCHEMA_VERSION}`);
}

/** A history from untrusted data (a backup file). Throws `INVALID_HISTORY` that names the field at fault, also for a company or a day given twice. */
export function parseOpenPositionDataset(value: unknown): OpenPositionDataset {
  const fields = recordAt("history", value, ["schemaVersion", "companies"]);
  readSchemaVersion("history", fields);
  const { companies } = fields;
  if (!Array.isArray(companies)) throw invalid("history.companies", "expected a list");
  const seen = new Set<string>();
  return {
    schemaVersion: OPEN_POSITIONS_SCHEMA_VERSION,
    companies: companies.map((item, index) => {
      const at = `history.companies[${index}]`;
      const entry = recordAt(at, item, ["company", "entries"]);
      const { company } = entry;
      if (typeof company !== "string" || company.trim() === "") throw invalid(`${at}.company`, "expected a non-empty text");
      if (seen.has(company)) throw invalid(at, `a second history of ${company}`);
      seen.add(company);
      return { company, entries: parseEntries(`${at}.entries`, entry["entries"]) };
    }),
  };
}

/**
 * Where the open-position history is kept: per company board (by `companyIdentity`) at most one count per day, for at most
 * `OPEN_POSITIONS_RETENTION_MONTHS` months. Rejects with `INVALID_HISTORY` for a stored history that cannot be read; it is left as it is.
 */
export interface OpenPositionStore {
  /** Records the counts of a run on `day` (`YYYY-MM-DD`): a count of the same day replaces the earlier one, and entries older than the retention are dropped from every company. */
  record(counts: readonly OpenPositionCount[], day: string): Promise<void>;
  /** The entries of a company in ascending order of day; empty when there are none. */
  entries(company: string): Promise<OpenPositionEntry[]>;
  /** The history of every company with entries: what a backup writes. */
  dataset(): Promise<OpenPositionDataset>;
  /** Replaces the whole history with `dataset`, which is checked first: an invalid one rejects with `INVALID_HISTORY` and nothing changes. */
  replaceDataset(dataset: OpenPositionDataset): Promise<void>;
}

/** The open-position store on a document store; each company is one document, so that recording one never rewrites the others. */
export function openPositionStoreOn(documents: DocumentStore): OpenPositionStore {
  const read = (stored: unknown, id: string): OpenPositionEntry[] => {
    try {
      const fields = recordAt("history", stored, ["schemaVersion", "entries"]);
      readSchemaVersion("history", fields);
      return parseEntries("history.entries", fields["entries"]);
    } catch (error) {
      if (error instanceof JobRadarError) throw new JobRadarError("INVALID_HISTORY", `The stored history of ${decodeURIComponent(id)} cannot be read and was left untouched. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const document = (entries: OpenPositionEntry[]) => ({ schemaVersion: OPEN_POSITIONS_SCHEMA_VERSION, entries });
  const idOf = (company: string) => encodeURIComponent(company);
  // Writes run one after another, so two quick runs never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    record: (counts, day) =>
      enqueue(async () => {
        if (!isDay(day)) throw invalid("day", "expected a day as YYYY-MM-DD");
        const open = new Map<string, number>();
        for (const { company, open: count } of counts) {
          if (company.trim() === "") throw invalid("company", "expected a non-empty text");
          if (!Number.isInteger(count) || count < 0) throw invalid(company, "expected a whole number of positions of zero or more");
          open.set(idOf(company), count);
        }
        // A history that cannot be read is left as it is and must not keep the others from being recorded; the failures are reported together at the end.
        const unreadable: JobRadarError[] = [];
        for (const id of await documents.ids()) {
          const count = open.get(id);
          try {
            if (count === undefined) {
              // Companies this run did not see lose their old entries; a company without any is removed.
              const stored = await documents.get(id);
              if (stored === undefined) continue;
              const kept = pruneOpenPositions(read(stored, id), day);
              if (kept.length === 0) await documents.remove(id);
              else await documents.put(id, document(kept));
            } else {
              await documents.update(id, (current) => document(recordOpenPositions(current === undefined ? [] : read(current, id), count, day)));
            }
          } catch (error) {
            if (!(error instanceof JobRadarError) || error.code !== "INVALID_HISTORY") throw error;
            unreadable.push(error);
          }
          open.delete(id);
        }
        for (const [id, count] of open) await documents.put(id, document([{ day, open: count }]));
        const [first] = unreadable;
        if (first === undefined) return;
        // One failure for the run, naming only the companies whose history is at fault.
        if (unreadable.length === 1) throw first;
        throw new JobRadarError("INVALID_HISTORY", unreadable.map(({ message }) => message).join(" "), { cause: first });
      }),
    async entries(company) {
      const id = idOf(company);
      const stored = await documents.get(id);
      return stored === undefined ? [] : read(stored, id);
    },
    async dataset() {
      const companies: OpenPositionDataset["companies"] = [];
      for (const id of await documents.ids()) {
        const stored = await documents.get(id);
        if (stored === undefined) continue;
        const entries = read(stored, id);
        if (entries.length > 0) companies.push({ company: decodeURIComponent(id), entries });
      }
      return { schemaVersion: OPEN_POSITIONS_SCHEMA_VERSION, companies };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseOpenPositionDataset(dataset);
        const keep = new Set<string>();
        for (const { company, entries } of checked.companies) {
          if (entries.length === 0) continue;
          keep.add(idOf(company));
          await documents.put(idOf(company), document(entries));
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}
