import { CONTACT_KINDS } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { FactList } from "../profile-import.js";
import type { FactRecord } from "../profile-session.js";

type ProfileText = Messages["setup"]["dialog"]["profile"];

export type InputKind = "text" | "number" | "lines" | "level" | "contact-kind";
export interface FieldSpec {
  key: string;
  input: InputKind;
  /** An empty input leaves the field out. */
  optional?: boolean;
}

/** The fields of each kind of fact, in the order forms show them. */
export const FIELDS: Record<FactList, readonly FieldSpec[]> = {
  positions: [
    { key: "title", input: "text" },
    { key: "company", input: "text" },
    { key: "start", input: "text" },
    { key: "end", input: "text", optional: true },
    { key: "summary", input: "text", optional: true },
    { key: "achievements", input: "lines" },
  ],
  skills: [
    { key: "name", input: "text" },
    { key: "years", input: "number", optional: true },
    { key: "lastUsedYear", input: "number", optional: true },
  ],
  languages: [
    { key: "name", input: "text" },
    { key: "level", input: "level" },
  ],
  education: [
    { key: "degree", input: "text" },
    { key: "institution", input: "text" },
    { key: "year", input: "number", optional: true },
  ],
  certifications: [
    { key: "name", input: "text" },
    { key: "year", input: "number", optional: true },
  ],
  contact: [
    { key: "kind", input: "contact-kind" },
    { key: "value", input: "text" },
  ],
};

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;

/** `fact` with the field of `spec` set from the raw input; an empty optional field (or empty number) is left out. */
export function factWithField(fact: FactRecord, spec: FieldSpec, raw: string): FactRecord {
  const value: unknown = spec.input === "number" ? (raw.trim() === "" ? undefined : Number(raw)) : spec.input === "lines" ? raw.split("\n").map((line) => line.trim()).filter((line) => line !== "") : raw;
  const empty = value === undefined || (spec.optional === true && value === "");
  const { [spec.key]: _old, ...others } = fact;
  return (empty ? others : { ...others, [spec.key]: value }) as FactRecord;
}

/** One labelled input of a fact. */
export function FactField({ text, list, spec, fact, onChange }: { text: ProfileText; list: FactList; spec: FieldSpec; fact: FactRecord; onChange: (raw: string) => void }) {
  const label = text.fields[list][spec.key as never] as string;
  const value = fact[spec.key];
  const common = { "data-field": spec.key };
  return (
    <label class="profile-field" data-kind={spec.input}>
      <span>{label}</span>
      {spec.input === "text" && <input type="text" {...common} autocomplete="off" value={typeof value === "string" ? value : ""} onInput={(event) => onChange((event.currentTarget as HTMLInputElement).value)} />}
      {spec.input === "number" && (
        <input
          type="number"
          {...common}
          step="any"
          value={typeof value === "number" ? value : ""}
          onInput={(event) => {
            const field = event.currentTarget as HTMLInputElement;
            // Text the browser cannot read as a number yet (a lone "-") is left to be finished, not erased.
            if (!field.validity.badInput) onChange(field.value);
          }}
        />
      )}
      {spec.input === "lines" && <textarea {...common} rows={3} value={Array.isArray(value) ? value.join("\n") : ""} onInput={(event) => onChange((event.currentTarget as HTMLTextAreaElement).value)} />}
      {spec.input === "level" && (
        <select {...common} value={String(value ?? "")} onChange={(event) => onChange((event.currentTarget as HTMLSelectElement).value)}>
          {!LEVELS.some((level) => level === value) && <option value={String(value ?? "")}>{String(value ?? "")}</option>}
          {LEVELS.map((level) => (
            <option value={level} key={level}>
              {level === "native" ? text.levelNative : level}
            </option>
          ))}
        </select>
      )}
      {spec.input === "contact-kind" && (
        <select {...common} value={String(value ?? "")} onChange={(event) => onChange((event.currentTarget as HTMLSelectElement).value)}>
          {CONTACT_KINDS.map((kind) => (
            <option value={kind} key={kind}>
              {text.contactKinds[kind]}
            </option>
          ))}
        </select>
      )}
    </label>
  );
}
