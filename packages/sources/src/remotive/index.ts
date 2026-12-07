import {
  JobRadarError,
  htmlToText,
  jobId,
  jobSummary,
  type JobSummary,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "remotive";
const SITE = "https://remotive.com";
const API = `${SITE}/api/remote-jobs`;
/** The most jobs one request asks for; the API lists the newest first and has no pages. */
const LIMIT = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Remotive response: ${detail}`);
}

/** A non-empty string, or a finite number as text. */
function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The response's entries, including ones that are no record. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
  return body["jobs"];
}

/** `full_time` becomes `full-time`. */
function employmentType(record: Record<string, unknown>): string | undefined {
  return text(record, "job_type")?.replace(/_/g, "-");
}

/** The job in `record`, or undefined when it lacks its id, company, title or URL. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const nativeId = text(record, "id");
  const company = text(record, "company_name");
  const title = text(record, "title");
  const url = text(record, "url");
  if (!nativeId || !company || !title || !url) return undefined;
  return jobSummary({
    source: SOURCE,
    nativeId,
    company,
    title,
    url,
    department: text(record, "category"),
    employmentType: employmentType(record),
    // The place candidates must live in ("Worldwide", "Germany", "Europe"); the runner's region filter reads it.
    locations: (text(record, "candidate_required_location") ?? "").split(/\s*[,;]\s*/),
    workModel: "remote",
    postedAt: text(record, "publication_date"),
    compensation: text(record, "salary"),
  });
}

/**
 * Remotive's remote-jobs API: an aggregator for remote jobs only, newest first, with the full text
 * (HTML) in the listing; the API has no pages and no place filter. Its terms ask to link every job to
 * its Remotive URL, to name Remotive as the source and not to pass the jobs on to other job boards;
 * the jobs appear with a delay of 24 hours. The API asks for few requests, so the plugin sends one per
 * run, the apps keep its answer for `sourceFreshnessMs` (6 hours) and the runner revalidates it with
 * `Last-Modified`.
 */
export const remotivePlugin: SourcePlugin = {
  id: SOURCE,
  label: "Remotive",
  kind: "aggregator",
  site: SITE,
  format: "json",
  official: true,
  terms: {
    url: "https://github.com/remotive-com/remote-jobs-api",
    attribution: { text: "Remote jobs from Remotive", url: SITE },
  },
  credentials: [],

  requests: () => [{ url: `${API}?limit=${LIMIT}`, label: "newest jobs" }],

  // An entry the plugin cannot read is left out and counted, so that one odd record does not hide the page.
  parse(body) {
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of entries(body)) {
      const job = isRecord(entry) ? toJob(entry) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  parseDescription(body, job) {
    const record = entries(body).find(
      (entry): entry is Record<string, unknown> => isRecord(entry) && jobId(SOURCE, text(entry, "id") ?? "") === job.id,
    );
    if (!record) return undefined;
    const html = record["description"];
    if (typeof html !== "string") throw unexpected(`job ${job.id} has no "description" text`);
    return htmlToText(html);
  },
};
