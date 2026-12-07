import {
  JobRadarError,
  htmlToText,
  jobId,
  jobSummary,
  type JobSummary,
  type ParseContext,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "recruitee";
const HOST = /^([a-z0-9][a-z0-9-]*)\.recruitee\.com$/i;
/** Subdomains of recruitee.com that are no company boards. */
const RESERVED = new Set(["www", "api", "app", "docs"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Recruitee response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** The board's entries, including those that are no record. */
function boardEntries(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body["offers"])) throw unexpected('the response has no "offers" list');
  return body["offers"];
}

/** The board's offer records by job id, built once per response body. */
const recordIndex = new WeakMap<object, Map<string, Record<string, unknown>>>();

function recordsById(body: unknown): Map<string, Record<string, unknown>> {
  const known = isRecord(body) ? recordIndex.get(body) : undefined;
  if (known) return known;
  const index = new Map<string, Record<string, unknown>>();
  for (const entry of boardEntries(body)) {
    if (!isRecord(entry)) continue;
    const nativeId = nativeIdOf(entry);
    if (nativeId === undefined) continue;
    const id = jobId(SOURCE, nativeId);
    if (!index.has(id)) index.set(id, entry);
  }
  if (isRecord(body)) recordIndex.set(body, index);
  return index;
}

/** The offer's id, which is a number in the API. */
function nativeIdOf(record: Record<string, unknown>): string | undefined {
  const id = record["id"];
  return typeof id === "number" && Number.isSafeInteger(id) ? String(id) : optionalString(record, "id");
}

/** Remote wins over hybrid, which wins over on-site: the API sets several flags together. */
function workModel(record: Record<string, unknown>): string | undefined {
  if (record["remote"] === true) return "remote";
  if (record["hybrid"] === true) return "hybrid";
  if (record["on_site"] === true) return "on-site";
  return undefined;
}

function places(record: Record<string, unknown>): (string | undefined)[] {
  const locations = Array.isArray(record["locations"]) ? record["locations"] : [];
  const named = locations.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const place = [optionalString(entry, "city") ?? optionalString(entry, "name"), optionalString(entry, "country")]
      .filter(Boolean)
      .join(", ");
    return place === "" ? [] : [place];
  });
  return named.length > 0 ? named : [optionalString(record, "location")];
}

/** The salary band; the API sends its amounts as text and rarely fills it. */
function compensation(record: Record<string, unknown>): string | undefined {
  const salary = record["salary"];
  if (!isRecord(salary)) return undefined;
  const amount = (field: string): string | undefined => {
    const value = salary[field];
    // A band of 0 means "not filled in".
    if (typeof value === "number") return Number.isFinite(value) && value !== 0 ? String(value) : undefined;
    const text = typeof value === "string" ? value.trim() : "";
    return /^\d+(\.\d+)?$/.test(text) && Number(text) !== 0 ? text : undefined;
  };
  const min = amount("min");
  const max = amount("max");
  if (min === undefined && max === undefined) return undefined;
  const range = min === undefined || max === undefined || min === max ? (min ?? max) : `${min}–${max}`;
  const period = optionalString(salary, "period");
  return [optionalString(salary, "currency"), range, period && `per ${period}`].filter(Boolean).join(" ");
}

/** The job in `record`, or undefined when it lacks its id, title or URL. */
function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary | undefined {
  const nativeId = nativeIdOf(record);
  const title = optionalString(record, "title");
  const url = optionalString(record, "careers_url");
  if (!nativeId || !title || !url) return undefined;
  const slug = context.company?.slug ?? "";
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? optionalString(record, "company_name") ?? slug,
    title,
    url,
    department: optionalString(record, "department"),
    employmentType: optionalString(record, "employment_type_code"),
    locations: places(record),
    workModel: workModel(record),
    postedAt: optionalString(record, "published_at") ?? optionalString(record, "created_at"),
    compensation: compensation(record),
    board: slug,
    changeStamp: optionalString(record, "updated_at"),
  });
}

/**
 * Recruitee's public careers API: every company has its own subdomain, and one request to
 * `<slug>.recruitee.com/api/offers/` returns its whole board with the full texts (HTML). The API
 * sends no cache validators, so every run loads the board again, and it mirrors the request's origin,
 * so browsers may call it. Recruitee's documentation sets 10 February 2027 as the deadline after which
 * calls without an authorization token answer 401; the runner reports that as `UNAUTHORIZED`.
 */
export const recruiteePlugin: SourcePlugin = {
  id: SOURCE,
  label: "Recruitee",
  kind: "board",
  site: "https://recruitee.com",
  format: "json",
  // Marked unofficial so that the source is off until the user turns it on (as Himalayas is): from 10 February 2027
  // Recruitee answers 401 to calls without a token that belongs to the employer, which job-radar cannot get.
  official: false,
  cors: true,
  terms: { url: "https://docs.recruitee.com/reference/intro-to-careers-site-api" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => {
      // A dot or an underscore would make the host name another host or an invalid one.
      if (/[._]/.test(company.slug)) {
        throw new JobRadarError("INVALID_CONFIG", `Recruitee: invalid slug ${JSON.stringify(company.slug)} (no "." or "_" allowed)`);
      }
      return {
        url: `https://${encodeURIComponent(company.slug)}.recruitee.com/api/offers/`,
        label: company.slug,
        context: { company },
      };
    }),

  // An offer the plugin cannot read is left out and counted, so that one odd record does not hide
  // the whole board.
  parse(body, context) {
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of boardEntries(body)) {
      const job = isRecord(entry) ? toJob(entry, context) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  board: {
    fromUrl(url) {
      const slug = HOST.exec(url.hostname)?.[1]?.toLowerCase();
      return slug && !RESERVED.has(slug) ? { slug } : undefined;
    },
    caseInsensitive: true,
    slugHint: "the part before .recruitee.com",
  },

  parseDescription(body, job) {
    const record = recordsById(body).get(job.id);
    if (!record) return undefined;
    // The API sends null for an empty field; an offer with neither text has no description.
    const description = optionalString(record, "description");
    const requirements = optionalString(record, "requirements");
    const text = [description, requirements].filter((part): part is string => part !== undefined).map(htmlToText).filter(Boolean).join("\n\n");
    return text === "" ? undefined : text;
  },
};
