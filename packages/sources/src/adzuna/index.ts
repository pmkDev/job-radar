import {
  JobRadarError,
  htmlToText,
  jobId,
  jobSummary,
  type JobSummary,
  type SourceConfig,
  type SourcePlugin,
  type SourceRequest,
} from "@job-radar/core";

const SOURCE = "adzuna";
/** Germany only: the terms ask for a link to the local Adzuna domain, and `site` is that of Germany. */
const SITE = "https://www.adzuna.de";
const API = "https://api.adzuna.com/v1/api/jobs/de/search";
const APP_ID = "app-id";
const APP_KEY = "app-key";
const PAGE_SIZE = 50;
const SIGN_UP = "https://developer.adzuna.com/signup";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Adzuna response: ${detail}`);
}

/** A non-empty string, or a finite number as text. */
function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function credential(config: SourceConfig, id: string): string | undefined {
  const value = config.credentials?.[id]?.trim();
  return value ? value : undefined;
}

/** The result list of a response, including entries that are no record. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["results"])) throw unexpected('no "results" list');
  return body["results"];
}

/** Adzuna marks words of the search in titles and snippets with tags and escapes characters as HTML entities. */
function plain(value: string | undefined): string | undefined {
  return value === undefined ? undefined : htmlToText(value).replace(/\s+/g, " ").trim() || undefined;
}

/** "50000–70000 EUR/year", only for a salary the employer gave: Adzuna's own estimates are not shown as a salary. */
function compensation(record: Record<string, unknown>): string | undefined {
  if (text(record, "salary_is_predicted") === "1") return undefined;
  const amount = (field: string): string | undefined => {
    const value = text(record, field);
    return value && Number(value) > 0 ? String(Math.round(Number(value))) : undefined;
  };
  const min = amount("salary_min");
  const max = amount("salary_max");
  if (!min && !max) return undefined;
  const range = min && max ? (min === max ? min : `${min}–${max}`) : min ? `from ${min}` : `up to ${max}`;
  return `${range} EUR/year`;
}

function nested(record: Record<string, unknown>, field: string): Record<string, unknown> | undefined {
  const value = record[field];
  return isRecord(value) ? value : undefined;
}

/** The job in `record`, or undefined when it lacks its id, company, title or link. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const nativeId = text(record, "id");
  const company = plain(text(nested(record, "company") ?? {}, "display_name"));
  const title = plain(text(record, "title"));
  // The terms send applicants to the redirect URL, unchanged.
  const url = text(record, "redirect_url");
  if (!nativeId || !company || !title || !url) return undefined;
  const area = nested(record, "location")?.["area"];
  const place = text(nested(record, "location") ?? {}, "display_name");
  const contract = [text(record, "contract_time"), text(record, "contract_type")].filter(Boolean).join(", ");
  return jobSummary({
    source: SOURCE,
    nativeId,
    company,
    title,
    url,
    department: text(nested(record, "category") ?? {}, "label"),
    employmentType: contract.replace(/_/g, "-"),
    // The place, then its areas ("Deutschland", "Bayern", "München"), so that the region filter finds a state or a country.
    locations: [place, ...(Array.isArray(area) ? area.filter((entry): entry is string => typeof entry === "string") : [])],
    postedAt: text(record, "created"),
    compensation: compensation(record),
  });
}

/** The URL of a result page: the credentials are query parameters, as the API takes them, and never leave the request. */
function searchUrl(term: string, page: number, appId: string, appKey: string, maxAgeDays: number | undefined): string {
  const age = maxAgeDays === undefined ? "" : `&max_days_old=${Math.max(1, maxAgeDays)}`;
  return `${API}/${page}?app_id=${encodeURIComponent(appId)}&app_key=${encodeURIComponent(appKey)}&results_per_page=${PAGE_SIZE}&what=${encodeURIComponent(term)}&sort_by=date${age}`;
}

/**
 * Adzuna's job search API for Germany: an aggregator, 50 jobs per page, newest first, one request chain per
 * search term. Every user brings their own free app id and app key; the API takes them as query parameters, so
 * the URL of every request holds them. The runner keeps them out of the cache and its messages, requests are
 * labelled by search term, and the plugin never names a URL in an error. The listing has a short snippet of the
 * text only. The terms ask for the word "Adzuna" linked to the local Adzuna domain with every job, and for the
 * redirect URL as the application link, unchanged; the free tier is meant for evaluation. The plugin does
 * not know whether browsers may call the API (CORS is unchecked without a key).
 */
export const adzunaPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Adzuna",
  kind: "aggregator",
  site: SITE,
  format: "json",
  // Marked unofficial so that the source is off until the user selects it (as Himalayas and the Bundesagentur are):
  // it needs the user's own key. The API itself is Adzuna's official one.
  official: false,
  terms: {
    url: "https://developer.adzuna.com",
    attribution: { text: "Jobs by Adzuna", url: SITE },
  },
  credentials: [
    {
      id: APP_ID,
      label: "Adzuna app id",
      envVar: "JOB_RADAR_ADZUNA_APP_ID",
      required: true,
      howToGetUrl: SIGN_UP,
      hint: "Free account at developer.adzuna.com. The free tier is meant for evaluation.",
    },
    {
      id: APP_KEY,
      label: "Adzuna app key",
      envVar: "JOB_RADAR_ADZUNA_APP_KEY",
      required: true,
      howToGetUrl: SIGN_UP,
      hint: "Shown next to the app id in your Adzuna account.",
    },
  ],

  settings: { maxPages: { default: 2, max: 5 } },

  // Without both values the source does not run, so that it sends nothing until the user has entered them.
  skip: (config) =>
    credential(config, APP_ID) && credential(config, APP_KEY)
      ? undefined
      : "Needs an Adzuna app id and app key (JOB_RADAR_ADZUNA_APP_ID, JOB_RADAR_ADZUNA_APP_KEY)",

  requests(config) {
    const appId = credential(config, APP_ID);
    const appKey = credential(config, APP_KEY);
    if (!appId || !appKey) return [];
    const terms = [...new Set((config.searchTerms ?? []).map((term) => term.trim()).filter(Boolean))];
    return terms.map((term) => ({ url: searchUrl(term, 1, appId, appKey, config.settings?.maxAgeDays), label: term }));
  },

  // The follow-up request changes only the page number in the path of the request's own URL.
  next(body, request: SourceRequest, page) {
    if (!isRecord(body) || !Array.isArray(body["results"]) || body["results"].length === 0) return undefined;
    const count = body["count"];
    if (typeof count !== "number" || page * PAGE_SIZE >= count) return undefined;
    const current = URL.parse(request.url);
    if (!current || current.origin !== "https://api.adzuna.com") return undefined;
    current.pathname = current.pathname.replace(/\/\d+$/, `/${page + 1}`);
    return { ...request, url: current.toString() };
  },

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
    const record = entries(body).find((entry): entry is Record<string, unknown> => isRecord(entry) && jobId(SOURCE, text(entry, "id") ?? "") === job.id);
    if (!record) return undefined;
    const snippet = text(record, "description");
    if (snippet === undefined) throw unexpected(`job ${job.id} has no "description" text`);
    return htmlToText(snippet);
  },
};
