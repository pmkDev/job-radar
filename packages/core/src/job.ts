import type { JobSummary, WorkModel } from "./posting.js";

/** The fields a plugin reads from a source, before they are normalized into a `JobSummary`. */
export interface JobFields {
  source: string;
  /** The source's own id for the job (see `jobId`). */
  nativeId: string;
  company: string;
  title: string;
  url: string;
  department?: string | undefined;
  team?: string | undefined;
  employmentType?: string | undefined;
  /** Empty entries and repeats are dropped. */
  locations?: readonly (string | undefined)[] | undefined;
  /** As the source words it ("Remote", "OnSite", "hybrid" …); anything else is `unknown`. */
  workModel?: string | undefined;
  /** Defaults to whether the work model is remote. */
  remote?: boolean | undefined;
  /** An ISO date or date-time; anything else is dropped. */
  postedAt?: string | undefined;
  compensation?: string | undefined;
  board?: string | undefined;
  changeStamp?: string | undefined;
}

const WORK_MODEL_WORDS: Readonly<Record<string, WorkModel>> = {
  remote: "remote",
  hybrid: "hybrid",
  onsite: "on-site",
  "on-site": "on-site",
  on_site: "on-site",
};

/** Single spaces, no zero-width characters, no surrounding space. */
function cleanText(value: string | undefined): string {
  return (value ?? "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
}

type OptionalText = "department" | "team" | "employmentType" | "postedOn" | "compensation" | "board" | "changeStamp";

/** Sets `key` only when the cleaned value is not empty, so empty fields are left out. */
function withText(key: OptionalText, value: string | undefined): Partial<Pick<JobSummary, OptionalText>> {
  const text = cleanText(value);
  return text ? { [key]: text } : {};
}

/** `<source>:<native id>`, with characters other than letters, digits, `.`, `:`, `-` in the native id as `_`. */
export function jobId(source: string, nativeId: string): string {
  return `${source}:${nativeId.replace(/[^\w.:-]+/g, "_")}`;
}

/** Builds a job summary in the one format every plugin returns. */
export function jobSummary(fields: JobFields): JobSummary {
  const workModel = WORK_MODEL_WORDS[cleanText(fields.workModel).toLowerCase()] ?? "unknown";
  const locations = [...new Set((fields.locations ?? []).map(cleanText).filter((place) => place !== ""))];
  const postedOn = /^\d{4}-\d{2}-\d{2}/.exec(fields.postedAt ?? "")?.[0];
  return {
    id: jobId(fields.source, fields.nativeId),
    source: fields.source,
    company: cleanText(fields.company),
    title: cleanText(fields.title),
    ...withText("department", fields.department),
    ...withText("team", fields.team),
    ...withText("employmentType", fields.employmentType),
    locations,
    workModel,
    remote: fields.remote ?? workModel === "remote",
    ...withText("postedOn", postedOn),
    url: fields.url,
    ...withText("compensation", fields.compensation),
    ...withText("board", fields.board),
    ...withText("changeStamp", fields.changeStamp),
  };
}
