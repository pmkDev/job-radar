import {
  JobRadarError,
  firstPathSegment,
  htmlToText,
  jobId,
  jobSummary,
  type JobSummary,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "workable";
const POSTING_HOST = "apply.workable.com";
const API = `https://${POSTING_HOST}/api/`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Workable response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** `apply.workable.com/<slug>/j/<shortcode>[/][?query][#fragment]`; the short link `/j/<shortcode>` names no company. */
function postingFromUrl(url: URL): PostingRef | undefined {
  if (url.hostname !== POSTING_HOST) return undefined;
  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
  const [slug, marker, nativeId, ...rest] = segments;
  const tail = rest.length === 0 || (rest.length === 1 && rest[0] === "apply");
  if (!slug || slug === "j" || slug === "api" || marker !== "j" || !nativeId || !tail) return undefined;
  return { company: { slug }, nativeId };
}

function place(location: Record<string, unknown>): string {
  return [optionalString(location, "city"), optionalString(location, "region"), optionalString(location, "country")]
    .filter(Boolean)
    .join(", ");
}

/** The visible places of the job; a job whose places are all hidden keeps the country of its own fields. */
function places(record: Record<string, unknown>): string[] {
  const listed = Array.isArray(record["locations"]) ? record["locations"] : [];
  const visible = listed.filter(isRecord).filter((location) => location["hidden"] !== true).map(place);
  if (visible.length > 0) return visible;
  if (listed.length === 0) return [[optionalString(record, "city"), optionalString(record, "country")].filter(Boolean).join(", ")];
  const countries = listed.filter(isRecord).map((location) => optionalString(location, "country"));
  const known = [...new Set(countries.filter((name): name is string => name !== undefined))];
  return known.length > 0 ? known : [optionalString(record, "country") ?? ""];
}

/** The job in `record`, or undefined when it lacks its shortcode, title or URL. */
function toJob(record: Record<string, unknown>, context: ParseContext, boardName: string | undefined): JobSummary | undefined {
  const nativeId = optionalString(record, "shortcode");
  const title = optionalString(record, "title");
  const url = optionalString(record, "url") ?? optionalString(record, "shortlink");
  if (!nativeId || !title || !url) return undefined;
  const slug = context.company?.slug ?? "";
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? boardName ?? slug,
    title,
    url,
    department: optionalString(record, "department") || optionalString(record, "function"),
    employmentType: optionalString(record, "employment_type"),
    locations: places(record),
    workModel: record["telecommuting"] === true ? "remote" : undefined,
    postedAt: optionalString(record, "published_on") ?? optionalString(record, "created_at"),
    board: slug,
  });
}

/**
 * Workable's widget API (unofficial, no key): one request per company returns its whole board without
 * full texts; a job's text comes from the detail request. The widget flags remote jobs only
 * (`telecommuting`), so every other job has an unknown work model. The detail request answers browsers
 * of other sites without CORS, so the source runs in Node and through the desktop transport only.
 */
export const workablePlugin: SourcePlugin = {
  id: SOURCE,
  label: "Workable",
  kind: "board",
  site: "https://www.workable.com",
  format: "json",
  official: false,
  cors: false,
  // The terms of the widget API were not checked (and the terms page was not reachable); the link is the vendor's site.
  terms: { url: "https://www.workable.com" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => ({
      url: `${API}v1/widget/accounts/${encodeURIComponent(company.slug)}`,
      label: company.slug,
      context: { company },
    })),

  // A job the plugin cannot read is left out and counted, so that one odd record does not hide the
  // whole board.
  parse(body, context) {
    if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
    const boardName = optionalString(body, "name");
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of body["jobs"]) {
      const job = isRecord(entry) ? toJob(entry, context, boardName) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  descriptionRequest: (job) => {
    if (!job.board) throw new JobRadarError("UNEXPECTED_RESPONSE", `Workable job ${job.id} has no board slug`);
    const nativeId = decodeURIComponent(job.id.slice(`${SOURCE}:`.length));
    return {
      url: `${API}v2/accounts/${encodeURIComponent(job.board)}/jobs/${encodeURIComponent(nativeId)}`,
      label: job.board,
    };
  },

  parseDescription(body, job) {
    if (!isRecord(body)) throw unexpected("the job is no record");
    const shortcode = optionalString(body, "shortcode");
    if (shortcode !== undefined && jobId(SOURCE, shortcode) !== job.id) return undefined;
    const parts = ["description", "requirements", "benefits"].map((field) => htmlToText(optionalString(body, field) ?? "")).filter(Boolean);
    if (parts.length === 0) throw unexpected(`job ${job.id} has no text`);
    return parts.join("\n\n");
  },

  postingFromUrl,

  board: {
    fromUrl(url) {
      const slug = url.hostname === POSTING_HOST ? firstPathSegment(url) : undefined;
      // `/j/<shortcode>` is the short link of a posting and `/api/` the API; neither names a company.
      return slug && slug !== "j" && slug !== "api" ? { slug } : undefined;
    },
    caseInsensitive: false,
    slugHint: "the part after apply.workable.com/",
  },
};
