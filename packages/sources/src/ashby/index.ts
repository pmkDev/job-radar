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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Ashby response: ${detail}`);
}

function requiredString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string") throw unexpected(`job field "${field}" is not a string`);
  return value;
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : undefined;
}

/** The board's jobs, including unlisted ones. */
function boardJobs(body: unknown): Record<string, unknown>[] {
  if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
  return body["jobs"].map((job) => {
    if (!isRecord(job)) throw unexpected("a job is not an object");
    return job;
  });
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

function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary {
  const slug = context.company?.slug ?? "";
  const isRemote = record["isRemote"];
  return jobSummary({
    source: SOURCE,
    nativeId: requiredString(record, "id"),
    company: context.company?.name ?? slug,
    title: requiredString(record, "title"),
    url: requiredString(record, "jobUrl"),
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
  terms: { url: "https://developers.ashbyhq.com/docs/public-job-posting-api" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => ({
      url: `${BOARD_API}${encodeURIComponent(company.slug)}?includeCompensation=true`,
      label: company.slug,
      context: { company },
    })),

  parse: (body, context) =>
    boardJobs(body)
      .filter((record) => record["isListed"] !== false)
      .map((record) => toJob(record, context)),

  parseDescription(body, job) {
    const record = boardJobs(body).find(
      (candidate) => typeof candidate["id"] === "string" && jobId(SOURCE, candidate["id"]) === job.id,
    );
    return record && requiredString(record, "descriptionPlain");
  },

  postingFromUrl,
};
