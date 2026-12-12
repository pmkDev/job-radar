import { parseAiCallRecord, type AiCallRecord, type AiTelemetrySink } from "./ai-telemetry.js";
import { JobRadarError } from "./errors.js";

/** The version of the telemetry section of a backup; raised when the format changes so that older readers refuse newer data. */
export const TELEMETRY_SCHEMA_VERSION = 1;

/** The fields of a stored record. Typed over `AiCallRecord`, so that a field added there fails the typecheck until it is listed here. */
const RECORD_FIELDS: Record<keyof AiCallRecord, true> = {
  timestamp: true,
  provider: true,
  operation: true,
  model: true,
  task: true,
  promptVersion: true,
  latencyMs: true,
  usage: true,
  cost: true,
  priceTableVersion: true,
  schemaFailures: true,
  retries: true,
  cacheHit: true,
  failure: true,
};

/** A span of time as ISO 8601 times: `from` included, `to` excluded. A side that is left out is open. */
export interface TelemetryRange {
  from?: string;
  to?: string;
}

/** What the telemetry section of a backup holds. */
export interface TelemetryDataset {
  schemaVersion: typeof TELEMETRY_SCHEMA_VERSION;
  /** In ascending order of time. */
  records: AiCallRecord[];
}

/**
 * Where the telemetry records of the app are kept, on this device only. Nothing here sends a record anywhere. Methods
 * reject with a `JobRadarError` (`INVALID_CONFIG`) when a record or a range is invalid or the store cannot be used.
 */
export interface TelemetryStore {
  /** Adds one record. A record that is not a valid `AiCallRecord` is refused; only its known fields are kept. */
  save(record: AiCallRecord): Promise<void>;
  /** The records whose start time is in `range`, oldest first; all of them without a range. */
  list(range?: TelemetryRange): Promise<AiCallRecord[]>;
  /** How many records `list` returns for `range`. */
  count(range?: TelemetryRange): Promise<number>;
  /** Every record: what a backup writes. */
  dataset(): Promise<TelemetryDataset>;
  /** Replaces all records with those of `dataset`, which is checked first: an invalid one rejects and nothing changes. */
  replaceDataset(dataset: TelemetryDataset): Promise<void>;
}

function invalid(where: string, detail: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Telemetry ${where}: ${detail}`);
}

/** A time as the ISO 8601 UTC text with milliseconds that sorts like the time itself; throws for a text that is no time. */
function normalizeTelemetryTime(where: string, value: unknown): string {
  const time = typeof value === "string" ? new Date(value).getTime() : Number.NaN;
  if (Number.isNaN(time)) throw invalid(where, "expected a time as ISO 8601 text");
  return new Date(time).toISOString();
}

/** A range with both sides as normalised times; throws for a side that is no time. */
export function normalizeTelemetryRange(range: TelemetryRange = {}): { from?: string; to?: string } {
  return {
    ...(range.from === undefined ? {} : { from: normalizeTelemetryTime("range.from", range.from) }),
    ...(range.to === undefined ? {} : { to: normalizeTelemetryTime("range.to", range.to) }),
  };
}

/**
 * A record from untrusted data, copied field by field (so a field this list does not know never flows on) with its time
 * normalised. Throws `INVALID_CONFIG` for anything that is not a complete record. `where` names the record in the message.
 */
export function readTelemetryRecord(where: string, value: unknown): AiCallRecord {
  const record = parseAiCallRecord(value);
  if (!record) throw invalid(where, "expected a complete call record");
  return { ...record, timestamp: normalizeTelemetryTime(`${where}.timestamp`, record.timestamp) };
}

/** Orders records by start time; records of one time keep their order. */
function sortTelemetry(records: readonly AiCallRecord[]): AiCallRecord[] {
  return [...records].sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
}

/**
 * The telemetry section of a backup from untrusted data. The whole section is checked: a section that is not an object
 * of this version, that has a field or a record field this format does not know (a prompt, an answer, a key), or that
 * holds one incomplete record, throws `INVALID_CONFIG` naming the place, so that nothing is replaced.
 */
export function parseTelemetryDataset(value: unknown): TelemetryDataset {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("section", "expected an object");
  const fields = value as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    if (key !== "schemaVersion" && key !== "records") throw invalid("section", `unknown field ${key}`);
  }
  if (fields["schemaVersion"] !== TELEMETRY_SCHEMA_VERSION) throw invalid("section.schemaVersion", `expected ${TELEMETRY_SCHEMA_VERSION}`);
  const { records } = fields;
  if (!Array.isArray(records)) throw invalid("section.records", "expected a list");
  return {
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    records: sortTelemetry(
      records.map((item, index) => {
        const where = `section.records[${index}]`;
        if (typeof item === "object" && item !== null) {
          for (const key of Object.keys(item)) {
            if (!Object.hasOwn(RECORD_FIELDS, key)) throw invalid(where, `unknown field ${key}`);
          }
        }
        return readTelemetryRecord(where, item);
      }),
    ),
  };
}

/** A telemetry store in memory, for tests and for runs without a database. */
export function memoryTelemetryStore(): TelemetryStore {
  let records: AiCallRecord[] = [];
  const within = (range: TelemetryRange | undefined): AiCallRecord[] => {
    const { from, to } = normalizeTelemetryRange(range);
    return sortTelemetry(records).filter(({ timestamp }) => (from === undefined || timestamp >= from) && (to === undefined || timestamp < to));
  };
  return {
    async save(record) {
      records.push(readTelemetryRecord("record", record));
    },
    async list(range) {
      return structuredClone(within(range));
    },
    async count(range) {
      return within(range).length;
    },
    async dataset() {
      return { schemaVersion: TELEMETRY_SCHEMA_VERSION, records: structuredClone(sortTelemetry(records)) };
    },
    async replaceDataset(dataset) {
      records = parseTelemetryDataset(dataset).records;
    },
  };
}

/** A sink that writes into a store, and a way to wait for the writes that are under way. */
export interface StoredTelemetry {
  sink: AiTelemetrySink;
  /** Resolves when every record handed to the sink so far is written or has failed. */
  settled(): Promise<void>;
}

/**
 * A telemetry sink on a store. The sink returns at once (the instrumented provider does not wait for a database) and
 * writes one record after another, in the order of the calls. A write that fails goes to `onError` and is otherwise
 * lost: telemetry never breaks a call.
 */
export function telemetrySinkOn(store: TelemetryStore, onError: (error: unknown) => void = () => undefined): StoredTelemetry {
  let queue: Promise<void> = Promise.resolve();
  return {
    sink: {
      record(call) {
        queue = queue
          .then(() => store.save(call))
          .catch((error: unknown) => {
            try {
              onError(error);
            } catch {
              // Telemetry must never break a call.
            }
          });
      },
    },
    settled: () => queue,
  };
}
