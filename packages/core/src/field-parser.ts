import { isDay } from "./day.js";
import { JobRadarError, type JobRadarErrorCode } from "./errors.js";

/** An object of untrusted data. */
export type Fields = Record<string, unknown>;

/** Checks of untrusted data that fail with one error code; see `fieldParser`. */
export interface FieldParser {
  /** The error for `detail` at `where`. */
  invalid(where: string, detail: string): JobRadarError;
  isRecord(value: unknown): value is Fields;
  /** `value` as an object that has no field outside `allowed`. */
  objectAt(where: string, value: unknown, allowed: readonly string[]): Fields;
  /** The text field `name`; a text of only whitespace counts as empty and is refused unless `empty` is set. */
  textAt(where: string, fields: Fields, name: string, options?: { empty?: boolean }): string;
  /** The text field `name`, or undefined when absent. */
  optionalTextAt(where: string, fields: Fields, name: string): string | undefined;
  /** The field `name` as a day `YYYY-MM-DD`. */
  dayAt(where: string, fields: Fields, name: string): string;
  /** Refuses a missing or foreign `schemaVersion`, and one above `current` with the advice to update the app. */
  schemaVersionAt(where: string, fields: Fields, current: number): void;
}

/** The checks for data of one kind, which fail with `code` and a message that starts with `Invalid ${kind}`. */
export function fieldParser(code: JobRadarErrorCode, kind: string): FieldParser {
  const invalid = (where: string, detail: string) => new JobRadarError(code, `Invalid ${kind}: ${where}: ${detail}`);
  const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
  const textAt: FieldParser["textAt"] = (where, fields, name, { empty = false } = {}) => {
    const value = fields[name];
    if (typeof value !== "string" || (!empty && value.trim() === "")) throw invalid(`${where}.${name}`, empty ? "expected a text" : "expected a non-empty text");
    return value;
  };
  return {
    invalid,
    isRecord,
    objectAt(where, value, allowed) {
      if (!isRecord(value)) throw invalid(where, "expected an object");
      for (const field of Object.keys(value)) if (!allowed.includes(field)) throw invalid(where, `unknown field "${field}"`);
      return value;
    },
    textAt,
    optionalTextAt: (where, fields, name) => (fields[name] === undefined ? undefined : textAt(where, fields, name, { empty: true })),
    dayAt(where, fields, name) {
      const value = textAt(where, fields, name);
      if (!isDay(value)) throw invalid(`${where}.${name}`, "expected a day as YYYY-MM-DD");
      return value;
    },
    schemaVersionAt(where, fields, current) {
      const version = fields["schemaVersion"];
      if (typeof version === "number" && version > current) {
        throw invalid(where, `written by a newer version of job-radar (schema version ${version}; this one reads up to ${current}): update the app`);
      }
      if (version !== current) throw invalid(`${where}.schemaVersion`, `expected ${current}`);
    },
  };
}
