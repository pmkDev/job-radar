import type { FieldParser } from "./field-parser.js";
import { WORK_MODELS, type WorkModel } from "./posting.js";

/** The posting as it was when the user rated it or applied: its fields and its full text, so that the record survives the posting disappearing. */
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

/** A snapshot from untrusted data, checked by `parser`, whose error code a failure carries. */
export function parsePostingSnapshot(parser: FieldParser, where: string, value: unknown): PostingSnapshot {
  const { invalid, objectAt, textAt, optionalTextAt, dayAt } = parser;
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
