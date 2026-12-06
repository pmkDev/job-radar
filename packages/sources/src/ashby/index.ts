import {
  JobRadarError,
  jobId,
  jobSummary,
  type JobSummary,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "ashby";
const POSTING_HOST = "jobs.ashbyhq.com";
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/";

/** `jobs.ashbyhq.com/<slug>/<posting-id>[/anything][?query][#fragment]` */
function postingFromUrl(url: URL): PostingRef | undefined {
  if (url.hostname !== POSTING_HOST) return undefined;
  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
  const [slug, nativeId] = segments;
  if (!slug || !nativeId) return undefined;
  return { company: { slug }, nativeId };
}

/** The first path segment, decoded; undefined when it is missing or malformed. */
function firstSegment(url: URL): string | undefined {
  try {
    return url.pathname.split("/").filter(Boolean).map(decodeURIComponent)[0];
  } catch {
    return undefined; // malformed percent-encoding: not a board URL we understand
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Ashby response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : undefined;
}

/** The board's job entries, including unlisted ones and entries that are no record. */
function boardEntries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
  return body["jobs"];
}

/** The board's job records, including unlisted ones. */
function boardJobs(body: unknown): Record<string, unknown>[] {
  return boardEntries(body).filter(isRecord);
}

/** The board's job records by job id, built once per response body. */
const recordIndex = new WeakMap<object, Map<string, Record<string, unknown>>>();

function recordsById(body: unknown): Map<string, Record<string, unknown>> {
  const known = isRecord(body) ? recordIndex.get(body) : undefined;
  if (known) return known;
  const index = new Map<string, Record<string, unknown>>();
  for (const record of boardJobs(body)) {
    const nativeId = record["id"];
    if (typeof nativeId === "string" && !index.has(jobId(SOURCE, nativeId))) index.set(jobId(SOURCE, nativeId), record);
  }
  if (isRecord(body)) recordIndex.set(body, index);
  return index;
}

function secondaryLocations(record: Record<string, unknown>): (string | undefined)[] {
  const secondary = record["secondaryLocations"];
  if (!Array.isArray(secondary)) return [];
  return secondary.map((entry) => (isRecord(entry) ? optionalString(entry, "location") : undefined));
}

function compensation(record: Record<string, unknown>): string | undefined {
  const details = record["compensation"];
  if (!isRecord(details)) return undefined;
  return (
    optionalString(details, "compensationTierSummary") ??
    optionalString(details, "scrapeableCompensationSalarySummary")
  );
}

/** The job in `record`, or undefined when it lacks its id, title or URL. */
function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary | undefined {
  const nativeId = optionalString(record, "id");
  const title = optionalString(record, "title");
  const url = optionalString(record, "jobUrl");
  if (!nativeId || !title || !url) return undefined;
  const slug = context.company?.slug ?? "";
  const isRemote = record["isRemote"];
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? slug,
    title,
    url,
    department: optionalString(record, "department"),
    team: optionalString(record, "team"),
    employmentType: optionalString(record, "employmentType"),
    locations: [optionalString(record, "location"), ...secondaryLocations(record)],
    workModel: optionalString(record, "workplaceType"),
    remote: typeof isRemote === "boolean" ? isRemote : undefined,
    postedAt: optionalString(record, "publishedAt"),
    compensation: compensation(record),
    board: slug,
  });
}

/**
 * Ashby's public job-board API: one request per company returns its whole board, full texts
 * included.
 */
export const ashbyPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Ashby",
  kind: "board",
  site: "https://www.ashbyhq.com",
  format: "json",
  official: true,
  cors: true,
  terms: { url: "https://developers.ashbyhq.com/docs/public-job-posting-api" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => ({
      url: `${BOARD_API}${encodeURIComponent(company.slug)}?includeCompensation=true`,
      label: company.slug,
      context: { company },
    })),

  // A job the plugin cannot read is left out and counted, so that one odd record does not hide the
  // whole board. Unlisted jobs are left out without counting.
  parse(body, context) {
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of boardEntries(body)) {
      if (isRecord(entry) && entry["isListed"] === false) continue;
      const job = isRecord(entry) ? toJob(entry, context) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  parseDescription(body, job) {
    const record = recordsById(body).get(job.id);
    if (!record) return undefined;
    const text = record["descriptionPlain"];
    if (typeof text !== "string") throw unexpected(`job ${job.id} has no "descriptionPlain" text`);
    return text;
  },

  postingFromUrl,

  board: {
    fromUrl(url) {
      const slug = url.hostname === POSTING_HOST ? firstSegment(url) : undefined;
      return slug ? { slug } : undefined;
    },
    caseInsensitive: false,
    slugHint: "the part after jobs.ashbyhq.com/",
  },
};
