import {
  JobRadarError,
  genericRegionId,
  jobId,
  jobSummary,
  type JobSummary,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
  type SourceRequest,
} from "@job-radar/core";

const SOURCE = "smartrecruiters";
const API = "https://api.smartrecruiters.com/v1/companies/";
const POSTING_HOST = "jobs.smartrecruiters.com";
const PAGE_SIZE = 100;
/**
 * The country codes of the generic regions that are a few countries. Big boards list thousands of
 * jobs worldwide, so such a region is read per country. Every other region, and a run without one,
 * reads the whole board, and the runner's region filter keeps what fits (remote jobs placed
 * elsewhere included).
 */
const COUNTRIES: ReadonlyMap<string, readonly string[]> = new Map([
  ["dach", ["de", "at", "ch"]],
  ["germany", ["de"]],
  ["us", ["us"]],
]);

const COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected SmartRecruiters response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : undefined;
}

/** The `label` of a `{ id, label }` field such as `department`. */
function label(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return isRecord(value) ? optionalString(value, "label") : undefined;
}

/** The company id is passed on exactly as configured. */
function listUrl(slug: string, country: string | undefined, offset: number): string {
  const filter = country === undefined ? "" : `&country=${country}`;
  return `${API}${encodeURIComponent(slug)}/postings?limit=${PAGE_SIZE}&offset=${offset}${filter}`;
}

/** `jobs.smartrecruiters.com/<CompanyId>/<posting id>[-<title words>]`. */
function postingFromUrl(url: URL): PostingRef | undefined {
  if (url.hostname !== POSTING_HOST) return undefined;
  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
  const [slug, last, ...rest] = segments;
  const nativeId = last?.split("-")[0];
  if (!slug || !nativeId || rest.length > 0 || !/^\d+$/.test(nativeId)) return undefined;
  return { company: { slug }, nativeId };
}

/** "Berlin, Germany" from the parts of a location; the source's `fullLocation` repeats empty parts. */
function place(location: Record<string, unknown>): string | undefined {
  const country = optionalString(location, "country");
  const countryName = country ? (COUNTRY_NAMES.of(country.toUpperCase()) ?? country) : undefined;
  const text = optionalString(location, "fullLocation")?.trim() || [optionalString(location, "city"), countryName].filter(Boolean).join(", ");
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(", ");
}

function workModel(location: Record<string, unknown>): string | undefined {
  if (location["remote"] === true) return "remote";
  if (location["hybrid"] === true) return "hybrid";
  // `remote: false, hybrid: false` is also sent where the flags were never set, so it says nothing.
  return undefined;
}

/** The job in `record`, or undefined when it lacks its id or title. */
function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary | undefined {
  const nativeId = optionalString(record, "id");
  const title = optionalString(record, "name");
  if (!nativeId || !title) return undefined;
  const owner = isRecord(record["company"]) ? record["company"] : {};
  const slug = context.company?.slug ?? optionalString(owner, "identifier") ?? "";
  if (!slug) return undefined;
  const location = isRecord(record["location"]) ? record["location"] : {};
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? optionalString(owner, "name") ?? slug,
    title,
    url: `https://${POSTING_HOST}/${encodeURIComponent(slug)}/${encodeURIComponent(nativeId)}`,
    department: label(record, "department"),
    team: label(record, "function"),
    employmentType: label(record, "typeOfEmployment"),
    locations: [place(location)],
    workModel: workModel(location),
    postedAt: optionalString(record, "releasedDate"),
    board: slug,
  });
}

const ENTITIES: ReadonlyMap<string, string> = new Map(Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }));

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      const surrogate = code >= 0xd800 && code <= 0xdfff;
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !surrogate ? String.fromCodePoint(code) : match;
    }
    return ENTITIES.get(name.toLowerCase()) ?? match;
  });
}

/** A section's HTML as plain text: list items as "- " lines, blocks separated by a blank line. */
function htmlToText(html: string): string {
  const text = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*\/\s*(h[1-6]|p|div|ul|ol)\s*>/gi, "\n\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text)
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * SmartRecruiters' public Posting API: one request chain per company and country lists its postings
 * (100 per page, paged by offset); a posting's text is not in the list and comes from its detail
 * request. The plugin asks per country for the regions that are a few countries, otherwise for the
 * whole board. The listing
 * has no change date, so a job carries no change stamp and its cached text is reloaded only after
 * the 30 days of the description cache.
 */
export const smartrecruitersPlugin: SourcePlugin = {
  id: SOURCE,
  label: "SmartRecruiters",
  kind: "board",
  site: "https://www.smartrecruiters.com",
  format: "json",
  official: true,
  terms: { url: "https://developers.smartrecruiters.com/docs/posting-api" },
  credentials: [],

  // A whole board can list thousands of postings; 10 pages are its first 1000 unless configured otherwise.
  settings: { maxPages: { default: 10 } },

  requests({ companies = [], region }) {
    const id = genericRegionId(region);
    const countries = id === undefined ? undefined : COUNTRIES.get(id);
    return companies.flatMap((company) =>
      countries
        ? countries.map((country) => ({ url: listUrl(company.slug, country, 0), label: `${company.slug} ${country}`, context: { company } }))
        : [{ url: listUrl(company.slug, undefined, 0), label: company.slug, context: { company } }],
    );
  },

  // A job the plugin cannot read is left out and counted, so that one odd record does not hide the
  // whole board.
  parse(body, context) {
    if (!isRecord(body) || !Array.isArray(body["content"])) throw unexpected('no "content" list');
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of body["content"]) {
      const job = isRecord(entry) ? toJob(entry, context) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  next(body, request): SourceRequest | undefined {
    if (!isRecord(body) || !Array.isArray(body["content"])) throw unexpected('no "content" list');
    const requested = Number(new URL(request.url).searchParams.get("offset"));
    const offset = Number.isInteger(requested) && requested >= 0 ? requested : 0;
    const total = body["totalFound"];
    const reached = offset + body["content"].length;
    if (body["content"].length === 0 || typeof total !== "number" || reached >= total) return undefined;
    const url = new URL(request.url);
    url.searchParams.set("offset", String(reached));
    return { ...request, url: url.toString() };
  },

  descriptionRequest: (job) => {
    const nativeId = decodeURIComponent(job.id.slice(`${SOURCE}:`.length));
    return {
      url: `${API}${encodeURIComponent(job.board ?? "")}/postings/${encodeURIComponent(nativeId)}`,
      label: job.board ?? job.id,
    };
  },

  parseDescription(body, job) {
    if (!isRecord(body)) throw unexpected("the posting is no record");
    const id = optionalString(body, "id");
    if (id !== undefined && jobId(SOURCE, id) !== job.id) return undefined;
    const ad = body["jobAd"];
    const sections = isRecord(ad) ? ad["sections"] : undefined;
    if (!isRecord(sections)) throw unexpected(`job ${job.id} has no "jobAd.sections"`);
    return Object.values(sections)
      .flatMap((section) => {
        if (!isRecord(section)) return [];
        const heading = optionalString(section, "title");
        const text = htmlToText(optionalString(section, "text") ?? "");
        return text ? [[heading, text].filter(Boolean).join("\n\n")] : [];
      })
      .join("\n\n");
  },

  postingFromUrl,
};
