import {
  JobRadarError,
  genericRegionId,
  jobId,
  jobSummary,
  type JobSummary,
  type SourceConfig,
  type SourcePlugin,
  type SourceRequest,
} from "@job-radar/core";
import { htmlToText } from "./html-text.js";

const SOURCE = "himalayas";
const SITE = "https://himalayas.app";
const API = `${SITE}/jobs/api/search`;
const CREDENTIAL = "api-key";
/**
 * The search's country filter for the generic regions that are a few countries; the filter includes
 * jobs open to people anywhere. Every other region, and a run without one, searches without a
 * country filter, and the runner's region filter keeps what fits.
 */
const COUNTRIES: ReadonlyMap<string, readonly string[]> = new Map([
  ["dach", ["Germany", "Austria", "Switzerland"]],
  ["germany", ["Germany"]],
  ["us", ["United States"]],
]);
const PAGE_SIZE = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Himalayas response: ${detail}`);
}

function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function strings(record: Record<string, unknown>, field: string): string[] {
  const value = record[field];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "") : [];
}

function number(record: Record<string, unknown>, field: string): number | undefined {
  const value = record[field];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function key(config: SourceConfig): string | undefined {
  const value = config.credentials?.[CREDENTIAL]?.trim();
  return value ? value : undefined;
}

function searchUrl(term: string, country: string | undefined, page: number): string {
  const filter = country === undefined ? "" : `&country=${encodeURIComponent(country)}`;
  return `${API}?q=${encodeURIComponent(term)}${filter}&sort=recent&page=${page}`;
}

/** The page's entries, including ones that are no record. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
  return body["jobs"];
}

/** The slug of the job: the last part of its Himalayas URL, without query. */
function slugOf(record: Record<string, unknown>): string | undefined {
  const link = text(record, "guid") ?? text(record, "applicationLink");
  const path = link?.split(/[?#]/)[0] ?? "";
  return path.split("/").filter(Boolean).pop();
}

/** The id the plugin gives a job: company slug and job slug, so that it does not depend on the application link's parameters. */
function nativeIdOf(record: Record<string, unknown>): string | undefined {
  const slug = slugOf(record);
  if (!slug) return undefined;
  const company = text(record, "companySlug");
  return company ? `${company}_${slug}` : slug;
}

/** `pubDate` is in Unix seconds and the time the job was last updated, not first published. */
function postedAt(record: Record<string, unknown>): string | undefined {
  const seconds = record["pubDate"];
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Whether the job's `expiryDate` (Unix seconds) has passed; the terms require removing expired jobs. */
function isExpired(record: Record<string, unknown>): boolean {
  const seconds = record["expiryDate"];
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds * 1000 <= Date.now();
}

/** "EUR 60,000–80,000 / year", only where the posting names an amount. */
function compensation(record: Record<string, unknown>): string | undefined {
  const amounts = [number(record, "minSalary"), number(record, "maxSalary")].filter((value): value is number => value !== undefined);
  if (amounts.length === 0) return undefined;
  const [low, high] = [Math.min(...amounts), Math.max(...amounts)].map((value) => value.toLocaleString("en-US"));
  const currency = text(record, "currency");
  const period = text(record, "salaryPeriod");
  return `${currency ? `${currency} ` : ""}${low === high ? low : `${low}–${high}`}${period ? ` / ${period.toLowerCase()}` : ""}`;
}

/** The job in `record`, or undefined when it lacks its id, company, title or link. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const nativeId = nativeIdOf(record);
  const company = text(record, "companyName");
  const title = text(record, "title");
  // The terms ask for the application link unchanged; the guid is the job's page at Himalayas.
  const url = text(record, "applicationLink") ?? text(record, "guid");
  if (!nativeId || !company || !title || !url) return undefined;
  const restrictions = strings(record, "locationRestrictions");
  return jobSummary({
    source: SOURCE,
    nativeId,
    company,
    title,
    url,
    department: strings(record, "parentCategories")[0] ?? strings(record, "categories")[0],
    employmentType: text(record, "employmentType"),
    locations: restrictions.length > 0 ? restrictions : ["Worldwide"],
    workModel: "remote",
    remote: true,
    postedAt: postedAt(record),
    compensation: compensation(record),
    // `pubDate` is the time of the last update, so it also tells when the text may have changed.
    changeStamp: postedAt(record),
  });
}

/**
 * Himalayas' remote jobs API: an aggregator for remote jobs, 20 per page, newest first, full texts
 * (HTML) in the listing. Without a key it answers 429 after a few requests and blocks for hours, so
 * the plugin is marked unofficial, which keeps it off unless it is selected. The optional key is sent
 * as a bearer token in a header. The API has no CORS; the runner revalidates pages with
 * `Last-Modified`. Its terms ask for the application link unchanged, a visible link to Himalayas
 * as the source, no passing jobs on to other job boards, and removing expired jobs.
 */
export const himalayasPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Himalayas",
  kind: "aggregator",
  site: SITE,
  format: "json",
  official: false,
  cors: false,
  terms: {
    url: `${SITE}/api`,
    attribution: { text: "Remote jobs from Himalayas", url: SITE },
  },
  credentials: [
    {
      id: CREDENTIAL,
      label: "Himalayas API key",
      envVar: "JOB_RADAR_HIMALAYAS_API_KEY",
      required: false,
      howToGetUrl: `${SITE}/api`,
      hint: "Optional. Without a key, Himalayas blocks a client for hours after a few requests.",
    },
  ],

  // Without a key the source blocks a client for hours after a few requests, so `next` reads only the first page then.
  settings: { maxPages: { default: 3, max: 10 } },

  requests(config) {
    const apiKey = key(config);
    const terms = [...new Set((config.searchTerms ?? []).map((term) => term.trim()).filter(Boolean))];
    const id = genericRegionId(config.region);
    const regionCountries = (id === undefined ? undefined : COUNTRIES.get(id)) ?? [undefined];
    // Without a key every request counts against a small limit, so a region of several countries is searched by its first one only.
    const countries = apiKey ? regionCountries : regionCountries.slice(0, 1);
    return terms.flatMap((term) =>
      countries.map((country) => ({
        url: searchUrl(term, country, 1),
        ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
        label: country === undefined ? term : `${term} ${country}`,
      })),
    );
  },

  // The follow-up URL is built here from the first one's search, so that it stays on the API host.
  next(body, request: SourceRequest, page) {
    if (!isRecord(body) || !Array.isArray(body["jobs"]) || body["jobs"].length === 0) return undefined;
    const total = body["totalCount"];
    if (!request.headers?.["Authorization"] || typeof total !== "number" || page * PAGE_SIZE >= total) return undefined;
    const current = URL.parse(request.url);
    const term = current?.searchParams.get("q");
    if (term === null || term === undefined) return undefined;
    return { ...request, url: searchUrl(term, current?.searchParams.get("country") ?? undefined, page + 1) };
  },

  // An entry the plugin cannot read is left out and counted, so that one odd record does not hide the page.
  parse(body) {
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of entries(body)) {
      // An expired job is left out without being counted: it was readable.
      if (isRecord(entry) && isExpired(entry)) continue;
      const job = isRecord(entry) ? toJob(entry) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  parseDescription(body, job) {
    const record = entries(body).find(
      (entry): entry is Record<string, unknown> => isRecord(entry) && jobId(SOURCE, nativeIdOf(entry) ?? "") === job.id,
    );
    if (!record) return undefined;
    const html = record["description"];
    if (typeof html !== "string") throw unexpected(`job ${job.id} has no "description" text`);
    return htmlToText(html);
  },
};
