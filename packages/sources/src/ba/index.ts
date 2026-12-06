import {
  JobRadarError,
  jobSummary,
  type JobSummary,
  type SourceConfig,
  type SourcePlugin,
  type SourceRequest,
} from "@job-radar/core";

const SOURCE = "ba";
const SITE = "https://www.arbeitsagentur.de/jobsuche/";
const DOCUMENTATION = "https://github.com/bundesAPI/jobsuche-api";
const BASE = "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service";
const CREDENTIAL = "api-key";
const KEY_HEADER = "X-API-Key";
/** Offer type 1: regular jobs (no self-employment, training or internships). */
const OFFER_TYPE = 1;
const PAGE_SIZE = 100;
/** Pages per search term; the unofficial API is asked for the newest 300 jobs of a term at most. */
const MAX_PAGES = 3;
const DEFAULT_MAX_AGE_DAYS = 30;
const MAX_AGE_DAYS_LIMIT = 100;

const COUNTRIES: Readonly<Record<string, string>> = {
  DEUTSCHLAND: "Deutschland",
  OESTERREICH: "Österreich",
  SCHWEIZ: "Schweiz",
  LIECHTENSTEIN: "Liechtenstein",
};
const DACH_COUNTRIES = new Set(Object.values(COUNTRIES));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Bundesagentur response: ${detail}`);
}

function text(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function key(config: SourceConfig): string | undefined {
  const value = config.credentials?.[CREDENTIAL]?.trim();
  return value ? value : undefined;
}

/** The days the search reaches back: the configured number, or the default. */
function maxAgeDays(config: SourceConfig): number {
  const days = config.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (!Number.isInteger(days) || days < 0 || days > MAX_AGE_DAYS_LIMIT) {
    throw new JobRadarError(
      "INVALID_CONFIG",
      `maxAgeDays for the Bundesagentur must be a whole number from 0 to ${MAX_AGE_DAYS_LIMIT}, got ${String(days)}`,
    );
  }
  return days;
}

function searchUrl(term: string, days: number, page: number): string {
  return `${BASE}/pc/v6/jobs?was=${encodeURIComponent(term)}&angebotsart=${OFFER_TYPE}&veroeffentlichtseit=${days}&size=${PAGE_SIZE}&page=${page}`;
}

/** The reference number as the detail request wants it: UTF-8 bytes in Base64. */
function base64(value: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}

/** "FRANKREICH" -> "Frankreich"; the four DACH countries get their German names. */
function countryName(land: string): string {
  const known = COUNTRIES[land.toUpperCase()];
  if (known) return known;
  return land
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/(^|[\s-])\p{L}/gu, (start) => start.toUpperCase());
}

function places(record: Record<string, unknown>): string[] {
  const locations = record["stellenlokationen"];
  if (!Array.isArray(locations)) return [];
  return locations.flatMap((entry) => {
    const address = isRecord(entry) ? entry["adresse"] : undefined;
    if (!isRecord(address)) return [];
    // A comma in a town name would read as the start of the country; a place without a town is unknown.
    const town = text(address, "ort")?.replaceAll(",", " ").replace(/\s+/g, " ").trim();
    const land = text(address, "land");
    if (!town) return [];
    return [land ? `${town}, ${countryName(land)}` : town];
  });
}

function employmentType(record: Record<string, unknown>): string {
  const time = record["arbeitszeitVollzeit"] === true ? "Vollzeit" : record["arbeitszeitVollzeit"] === false ? "Teilzeit" : undefined;
  const contract = { BEFRISTET: "befristet", UNBEFRISTET: "unbefristet" }[String(record["vertragsdauer"])];
  return [time, contract].filter(Boolean).join(", ");
}

/** "EUR 65,000–70,000", only where the posting names a salary. */
function compensation(record: Record<string, unknown>): string | undefined {
  const named = text(record, "verguetungsangabe");
  if (!named || named === "KEINE_ANGABEN") return undefined;
  const amounts = [record["gehaltsspanneVon"], record["gehaltsspanneBis"]].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
  if (amounts.length === 0) return undefined;
  const [low, high] = [Math.min(...amounts), Math.max(...amounts)].map((value) => value.toLocaleString("en-US"));
  return `EUR ${low === high ? low : `${low}–${high}`}`;
}

/** The job in `record`, or undefined when it lacks its reference number, employer or title. */
function toJob(record: Record<string, unknown>): JobSummary | undefined {
  const reference = text(record, "referenznummer");
  const company = text(record, "firma");
  const title = text(record, "stellenangebotsTitel");
  if (!reference || !company || !title) return undefined;
  return jobSummary({
    source: SOURCE,
    nativeId: reference,
    company,
    title,
    url: `${SITE}jobdetail/${encodeURIComponent(reference)}`,
    department: text(record, "hauptberuf"),
    employmentType: employmentType(record),
    locations: places(record),
    // `homeofficemoeglich` means partly at home, not fully remote.
    workModel: record["homeofficemoeglich"] === true ? "hybrid" : undefined,
    remote: false,
    postedAt: text(record, "datumErsteVeroeffentlichung"),
    compensation: compensation(record),
    changeStamp: text(record, "aenderungsdatum"),
  });
}

/** The page's entries, including ones that are no record. A search without results has no list. */
function entries(body: unknown): unknown[] {
  if (!isRecord(body)) throw unexpected("no search result");
  const list = body["ergebnisliste"];
  if (Array.isArray(list)) return list;
  if (body["maxErgebnisse"] === 0) return [];
  throw unexpected('no "ergebnisliste"');
}

/**
 * The Bundesagentur für Arbeit's job search (Jobsuche): an aggregator behind an unofficially
 * documented API (github.com/bundesAPI/jobsuche-api) that wants a public API key in the `X-API-Key`
 * header, so it is marked unofficial. It has no CORS and sends no cache validators. The search
 * (`/pc/v6/jobs`) holds no full text; the detail request (`/pc/v4/jobdetails/<base64 reference number>`)
 * does. The key comes from the configuration and goes into request headers only.
 */
export const baPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Bundesagentur für Arbeit",
  kind: "aggregator",
  site: SITE,
  format: "json",
  official: false,
  cors: false,
  terms: {
    url: DOCUMENTATION,
    attribution: { text: "Jobsuche der Bundesagentur für Arbeit", url: SITE },
  },
  credentials: [
    {
      id: CREDENTIAL,
      label: "Jobsuche API key",
      envVar: "JOB_RADAR_BA_API_KEY",
      required: true,
      howToGetUrl: DOCUMENTATION,
      hint: "The key is documented publicly in the bundesAPI project for the Jobsuche API. The API is unofficial and the Bundesagentur may change the key.",
    },
  ],

  skip: (config) => (key(config) ? undefined : "no key"),

  requests(config) {
    const apiKey = key(config);
    if (!apiKey) return [];
    const days = maxAgeDays(config);
    const terms = [...new Set((config.searchTerms ?? []).map((term) => term.trim()).filter(Boolean))];
    return terms.map((term) => ({ url: searchUrl(term, days, 1), headers: { [KEY_HEADER]: apiKey }, label: term }));
  },

  // The follow-up URL is built here from the first one's search, so that it stays on the API host.
  next(body, request: SourceRequest, page) {
    if (!isRecord(body) || !Array.isArray(body["ergebnisliste"]) || body["ergebnisliste"].length === 0) return undefined;
    const total = body["maxErgebnisse"];
    if (typeof total !== "number" || page >= MAX_PAGES || page * PAGE_SIZE >= total) return undefined;
    const current = URL.parse(request.url);
    const term = current?.searchParams.get("was");
    const age = current?.searchParams.get("veroeffentlichtseit");
    if (term === null || term === undefined || age === null || age === undefined || !Number.isInteger(Number(age))) return undefined;
    return { ...request, url: searchUrl(term, Number(age), page + 1) };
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

  // The list holds jobs of the German, Austrian and Swiss employment services and some abroad. A place
  // that names no country, or no town, stays; a job is dropped only when every place names a country outside DACH.
  keep: (job) =>
    job.locations.length === 0 ||
    job.locations.some((place) => {
      const country = place.includes(",") ? place.slice(place.lastIndexOf(",") + 1).trim() : undefined;
      return country === undefined || DACH_COUNTRIES.has(country);
    }),

  descriptionRequest(job, config) {
    const apiKey = key(config);
    if (!apiKey) throw new JobRadarError("INVALID_CONFIG", "The Bundesagentur's full text needs an API key (no key configured)");
    const reference = decodeURIComponent(job.id.slice(`${SOURCE}:`.length));
    return { url: `${BASE}/pc/v4/jobdetails/${base64(reference)}`, headers: { [KEY_HEADER]: apiKey }, label: job.id };
  },

  parseDescription(body, job) {
    if (!isRecord(body)) throw unexpected("no job detail");
    const description = body["stellenangebotsBeschreibung"];
    if (typeof description !== "string") throw unexpected(`job ${job.id} has no "stellenangebotsBeschreibung" text`);
    return description.trim();
  },
};
