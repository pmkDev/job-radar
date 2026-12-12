import {
  JobRadarError,
  normalizeTelemetryRange,
  parseTelemetryDataset,
  readTelemetryRecord,
  TELEMETRY_SCHEMA_VERSION,
  type AiCallRecord,
  type TelemetryDataset,
  type TelemetryRange,
  type TelemetryStore,
} from "@job-radar/core";
import { completed, type IndexedDbDatabase, type StoreDeclaration } from "./indexeddb-database.js";

/**
 * The object store that holds the telemetry records; added with database version 7. It is user data, not a cache: a local
 * data export carries it. A record is kept under the key `<start time>#<suffix>`: the start time is ISO 8601 UTC with
 * milliseconds, so the keys sort by time; a time range is read from the keys.
 */
export const telemetryStoreDeclaration: StoreDeclaration = { name: "telemetry", since: 7 };

let counter = 0;

/** A key that sorts by start time and is unique, also for records of one millisecond and across tabs. */
function keyOf(timestamp: string): string {
  counter += 1;
  return `${timestamp}#${Math.random().toString(36).slice(2, 10)}${counter.toString(36)}`;
}

/** Whether a key (`<start time>#<suffix>`) is in the range: `<time>#...` sorts after `<time>` itself, so `from` is included and `to` is not. */
function keyInRange(key: IDBValidKey, { from, to }: { from?: string; to?: string }): boolean {
  if (typeof key !== "string") return false;
  return (from === undefined || key >= from) && (to === undefined || key < to);
}

function databaseError(error: unknown): JobRadarError {
  if (error instanceof JobRadarError) return error;
  return new JobRadarError("INVALID_CONFIG", "The browser database cannot be used for the telemetry: it is not available, blocked or full", { cause: error });
}

/**
 * The telemetry store in the object store `telemetry` of `database`. A record is checked and copied field by field before it
 * is written, so nothing but the fields of a call record reaches the database. Uses no network.
 */
export function telemetryStoreIn(database: IndexedDbDatabase): TelemetryStore {
  const name = telemetryStoreDeclaration.name;

  async function list(range: TelemetryRange | undefined): Promise<AiCallRecord[]> {
    try {
      const bounds = normalizeTelemetryRange(range);
      const { transaction, store } = await database.transaction(name, "readonly");
      const keys = store.getAllKeys();
      const values = store.getAll();
      await completed(transaction);
      // Keys and values come in the same order. A stored value that is no valid record (written by something else) is left out, not repaired.
      return (values.result as unknown[]).flatMap((value, index) => {
        if (!keyInRange(keys.result[index] as IDBValidKey, bounds)) return [];
        try {
          return [readTelemetryRecord("record", value)];
        } catch {
          return [];
        }
      });
    } catch (error) {
      throw databaseError(error);
    }
  }

  return {
    async save(record) {
      const checked = readTelemetryRecord("record", record);
      try {
        const { transaction, store } = await database.transaction(name, "readwrite");
        store.put(checked, keyOf(checked.timestamp));
        await completed(transaction);
      } catch (error) {
        throw databaseError(error);
      }
    },
    list,
    // The same records as `list`, so that a stored value that is no record is in neither.
    count: async (range) => (await list(range)).length,
    async dataset(): Promise<TelemetryDataset> {
      return { schemaVersion: TELEMETRY_SCHEMA_VERSION, records: await list(undefined) };
    },
    async replaceDataset(dataset) {
      const { records } = parseTelemetryDataset(dataset);
      try {
        // One transaction: the old records go and the new ones come, or nothing changes.
        const { transaction, store } = await database.transaction(name, "readwrite");
        store.clear();
        for (const record of records) store.put(record, keyOf(record.timestamp));
        await completed(transaction);
      } catch (error) {
        throw databaseError(error);
      }
    },
  };
}
