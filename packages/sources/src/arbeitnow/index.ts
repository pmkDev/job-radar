import {
  JobRadarError,
  jobId,
  jobSummary,
  type JobSummary,
  type SourcePlugin,
  type SourceRequest,
} from "@job-radar/core";
import { htmlToText } from "./html-text.js";

const SOURCE = "arbeitnow";
const API = "https://www.arbeitnow.com/api/job-board-api";
/** The API ignores its `search` and `remote` parameters, so the plugin reads the newest pages and filters itself. */
const DEFAULT_PAGES = 10;

const HOME_OFFICE = /\bremote\b|home ?office/i;
const DACH =
  /germany|deutschland|berlin|munich|münchen|muenchen|hamburg|frankfurt|cologne|köln|koeln|stuttgart|düsseldorf|duesseldorf|leipzig|dresden|nürnberg|nuremberg|hannover|bremen|dortmund|\bessen\b|\bbonn\b|mannheim|karlsruhe|heidelberg|freiburg|augsburg|münster|aachen|potsdam|mainz|wiesbaden|darmstadt|regensburg|\bulm\b|\bkiel\b|lübeck|rostock|erlangen|ingolstadt|wolfsburg|braunschweig|\bjena\b|bochum|duisburg|bielefeld|walldorf|baden-württemberg|bayern|bavaria|nordrhein|\bnrw\b|hessen|niedersachsen|sachsen|thüringen|brandenburg|schleswig-holstein|rheinland|saarland|mecklenburg|austria|österreich|oesterreich|vienna|\bwien\b|\bgraz\b|\blinz\b|salzburg|innsbruck|klagenfurt|switzerland|schweiz|suisse|svizzera|zurich|zürich|geneva|genf|genève|basel|\bbern\b|lausanne|lucerne|luzern|\bzug\b|st\.? ?gallen|winterthur|lugano|liechtenstein|\bdach\b|würzburg|kassel|trier|erfurt|magdeburg|chemnitz|osnabrück|oldenburg|konstanz|heilbronn|bamberg|wuppertal|paderborn|göttingen|halle|gießen|giessen|reutlingen|pforzheim|ludwigshafen|saarbrücken|koblenz|flensburg|villach|dornbirn|bregenz|st\. pölten|chur|schaffhausen|dusseldorf|nurnberg|munchen/i;
/** A US-style place such as "Vienna, VA": a comma and a two-letter state that is no DACH country code. */
const STATE_SUFFIX = /,\s*(?!DE\b|AT\b|CH\b)[A-Z]{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Arbeitnow response: ${detail}`);
}

function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function strings(record: Record<string, unknown>, field: string): string[] {
  const value = record[field];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The page's entries, including ones that are no record. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["data"])) throw unexpected('no "data" list');
  return body["data"];
}

/** `created_at` is in Unix seconds. */
function postedAt(record: Record<string, unknown>): string | undefined {
  const seconds = record["created_at"];
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** The job in `record`, or undefined when it lacks its slug, company, title or URL. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const nativeId = text(record, "slug");
  const company = text(record, "company_name");
  const title = text(record, "title");
  const url = text(record, "url");
  if (!nativeId || !company || !title || !url) return undefined;
  const location = text(record, "location");
  const remote = record["remote"] === true || HOME_OFFICE.test(location ?? "");
  return jobSummary({
    source: SOURCE,
    nativeId,
    company,
    title,
    url,
    department: strings(record, "tags")[0],
    employmentType: strings(record, "job_types").join(", "),
    locations: [location],
    workModel: remote ? "remote" : undefined,
    remote,
    postedAt: postedAt(record),
  });
}

/**
 * Arbeitnow's job board API: an aggregator with a German focus, newest jobs first, 300 per page, full
 * texts (HTML) in the listing. Its terms ask for a link back to the site and moderate use; the runner
 * revalidates pages with `Last-Modified`.
 */
export const arbeitnowPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Arbeitnow",
  kind: "aggregator",
  site: "https://www.arbeitnow.com",
  format: "json",
  official: true,
  terms: {
    url: "https://www.arbeitnow.com/blog/job-board-api",
    attribution: { text: "Jobs from Arbeitnow", url: "https://www.arbeitnow.com" },
  },
  credentials: [],

  requests: () => [{ url: `${API}?page=1`, label: "newest pages" }],

  // The follow-up URL is built here, not taken from the response, so that it stays on the API host.
  next(body, request: SourceRequest, page) {
    if (!isRecord(body) || !Array.isArray(body["data"]) || body["data"].length === 0) return undefined;
    const links = body["links"];
    if (!isRecord(links) || typeof links["next"] !== "string" || page >= DEFAULT_PAGES) return undefined;
    return { ...request, url: `${API}?page=${page + 1}` };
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

  keep: (job) => job.remote || job.locations.some((place) => DACH.test(place) && !STATE_SUFFIX.test(place)),

  parseDescription(body, job) {
    const record = entries(body).find(
      (entry): entry is Record<string, unknown> => isRecord(entry) && jobId(SOURCE, String(entry["slug"])) === job.id,
    );
    if (!record) return undefined;
    const html = record["description"];
    if (typeof html !== "string") throw unexpected(`job ${job.id} has no "description" text`);
    return htmlToText(html);
  },
};
