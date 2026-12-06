import {
  JobRadarError,
  genericRegionId,
  htmlToText,
  jobId,
  jobSummary,
  type JobSummary,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "jobicy";
const API = "https://jobicy.com/api/v2/remote-jobs";
/**
 * The API's geo values for the generic regions; `dach` is no value. A geo filter also returns broader
 * jobs ("Europe", "Anywhere") that allow the place, which the runner's region filter sorts out. A
 * region of the user's own gets no geo value.
 */
const GEOS: ReadonlyMap<string, readonly string[]> = new Map([
  ["dach", ["germany", "austria", "switzerland"]],
  ["dach-or-remote", ["germany", "austria", "switzerland", "europe", "anywhere"]],
  ["germany", ["germany"]],
  ["europe", ["europe"]],
  ["us", ["usa"]],
  ["remote-worldwide", ["anywhere"]],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Jobicy response: ${detail}`);
}

/** A non-empty string, or a finite number as text. */
function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function strings(record: Record<string, unknown>, field: string): string[] {
  const value = record[field];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The page's entries, including ones that are no record. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
  return body["jobs"];
}

/** The salary as the source words it, for example `50000–70000 EUR yearly`. */
function compensation(record: Record<string, unknown>): string | undefined {
  // A 0 stands for "not given" in feeds like this one; text that is no positive number is no salary.
  const amount = (field: string): string | undefined => {
    const value = text(record, field);
    return value && Number(value) > 0 ? value : undefined;
  };
  const min = amount("salaryMin");
  const max = amount("salaryMax");
  if (!min && !max) return undefined;
  const range = min && max ? (min === max ? min : `${min}–${max}`) : min ? `from ${min}` : `up to ${max}`;
  return [range, text(record, "salaryCurrency"), text(record, "salaryPeriod")].filter(Boolean).join(" ");
}

/** The job in `record`, or undefined when it lacks its id, company, title or URL. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const nativeId = text(record, "id");
  const company = text(record, "companyName");
  const title = text(record, "jobTitle");
  const url = text(record, "url");
  if (!nativeId || !company || !title || !url) return undefined;
  return jobSummary({
    source: SOURCE,
    nativeId,
    company,
    title,
    url,
    department: strings(record, "jobIndustry")[0],
    employmentType: strings(record, "jobType").join(", "),
    locations: (text(record, "jobGeo") ?? "").split(/\s*,\s*/),
    workModel: "remote",
    postedAt: text(record, "pubDate"),
    compensation: compensation(record),
  });
}

/**
 * Jobicy's remote-jobs API: an aggregator for remote jobs only, 100 per request, with the full text
 * (HTML) in the listing. Its terms ask to credit Jobicy with a link and to send applicants to each
 * job's original URL, which is the job's `url`. The runner revalidates pages with `Last-Modified`.
 */
export const jobicyPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Jobicy",
  kind: "aggregator",
  site: "https://jobicy.com",
  format: "json",
  official: true,
  terms: {
    url: "https://jobi.cy/apidocs",
    attribution: { text: "Remote jobs from Jobicy", url: "https://jobicy.com" },
  },
  credentials: [],

  requests({ region }) {
    const id = genericRegionId(region);
    const geos = id === undefined ? undefined : GEOS.get(id);
    if (!geos) return [{ url: `${API}?count=100`, label: "all" }];
    return geos.map((geo) => ({ url: `${API}?count=100&geo=${geo}`, label: geo }));
  },

  // An entry the plugin cannot read is left out and counted, so that one odd record does not hide the page.
  // The geo lists overlap, so an unreadable entry in several of them is counted once per list.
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
    const html = record["jobDescription"];
    if (typeof html !== "string") throw unexpected(`job ${job.id} has no "jobDescription" text`);
    return htmlToText(html);
  },
};
