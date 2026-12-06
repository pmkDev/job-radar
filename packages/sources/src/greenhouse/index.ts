import {
  JobRadarError,
  jobId,
  jobSummary,
  type JobSummary,
  type CompanyRef,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "greenhouse";
const API = "https://boards-api.greenhouse.io/v1/boards/";
const POSTING_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);
const REMOTE_WORDS = /\bremote\b|anywhere|home ?office|home[- ]based|work from home|\bwfh\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Greenhouse response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : undefined;
}

/** `<host>/<slug>/jobs/<id>`, or the embed form `boards.greenhouse.io/embed/job_app?for=<slug>&token=<id>`. */
function postingFromUrl(url: URL): PostingRef | undefined {
  if (!POSTING_HOSTS.has(url.hostname)) return undefined;
  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
  if (segments[0] === "embed") {
    const slug = url.searchParams.get("for");
    const nativeId = url.searchParams.get("token");
    return slug && nativeId ? { company: { slug }, nativeId } : undefined;
  }
  const [slug, jobs, nativeId] = segments;
  if (!slug || jobs !== "jobs" || !nativeId) return undefined;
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

/** `<host>/<slug>[/...]`, or the embed form `<host>/embed/job_board?for=<slug>`. */
function boardFromUrl(url: URL): CompanyRef | undefined {
  if (!POSTING_HOSTS.has(url.hostname)) return undefined;
  const first = firstSegment(url);
  const slug = first === "embed" ? url.searchParams.get("for") : first;
  return slug ? { slug } : undefined;
}

function metadataText(record: Record<string, unknown>, name: RegExp): string | undefined {
  const metadata = record["metadata"];
  if (!Array.isArray(metadata)) return undefined;
  for (const entry of metadata) {
    if (!isRecord(entry) || !name.test(optionalString(entry, "name") ?? "")) continue;
    const value = entry["value"];
    const text = Array.isArray(value) ? value.filter((item) => typeof item === "string").join(", ") : value;
    if (typeof text === "string" && text !== "") return text;
  }
  return undefined;
}

/** The work model from the "Location Type" metadata, else from the words of the location text. */
function workModel(record: Record<string, unknown>, location: string): string {
  const declared = metadataText(record, /^(location|workplace|work) ?type$|remote status/i);
  if (declared) {
    if (/hybrid/i.test(declared)) return "hybrid";
    if (/remote/i.test(declared)) return "remote";
    if (/on-?site|office/i.test(declared)) return "on-site";
    return "unknown";
  }
  return REMOTE_WORDS.test(location) ? "remote" : "unknown";
}

function amount(cents: unknown): string | undefined {
  return typeof cents === "number" ? (cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) : undefined;
}

/** The pay bands as "80,000 – 100,000 EUR", several bands separated by "; ". */
function compensation(record: Record<string, unknown>): string | undefined {
  const ranges = record["pay_input_ranges"];
  if (!Array.isArray(ranges)) return undefined;
  const bands = ranges.flatMap((band: unknown) => {
    if (!isRecord(band)) return [];
    const min = amount(band["min_cents"]);
    const max = amount(band["max_cents"]);
    const currency = optionalString(band, "currency_type");
    return min && max && currency ? [`${min} – ${max} ${currency}`] : [];
  });
  return bands.length > 0 ? bands.join("; ") : undefined;
}

function nativeIdOf(record: Record<string, unknown>): string | undefined {
  const id = record["id"];
  return typeof id === "number" || typeof id === "string" ? String(id) : undefined;
}

/** The job in `record`, or undefined when it lacks its id, title or URL. */
function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary | undefined {
  const nativeId = nativeIdOf(record);
  const title = optionalString(record, "title");
  const url = optionalString(record, "absolute_url");
  if (!nativeId || !title || !url) return undefined;
  const slug = context.company?.slug ?? "";
  const place = isRecord(record["location"]) ? (optionalString(record["location"], "name") ?? "") : "";
  const departments = record["departments"];
  const department = Array.isArray(departments) && isRecord(departments[0]) ? optionalString(departments[0], "name") : undefined;
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? optionalString(record, "company_name") ?? slug,
    title,
    url,
    department: department ?? metadataText(record, /^department$/i),
    employmentType: metadataText(record, /employment type|time type|types? of hiring/i),
    locations: place.split(/\s*[;|]\s*/),
    workModel: workModel(record, place),
    postedAt: optionalString(record, "first_published"),
    compensation: compensation(record),
    board: slug,
    changeStamp: optionalString(record, "updated_at"),
  });
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

/** Greenhouse's `content` is HTML that is escaped once; this returns it as plain text. */
function contentToText(content: string): string {
  const html = decodeEntities(content);
  const text = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*h[1-6][^>]*>/gi, "\n\n")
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
 * Greenhouse's public Job Board API: one request per company lists its board with pay bands but
 * without texts (no `content=true`, which would make large boards ten megabytes); a job's text comes
 * from its detail request.
 */
export const greenhousePlugin: SourcePlugin = {
  id: SOURCE,
  label: "Greenhouse",
  kind: "board",
  site: "https://www.greenhouse.com",
  format: "json",
  official: true,
  terms: { url: "https://developers.greenhouse.io/job-board.html" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => ({
      url: `${API}${encodeURIComponent(company.slug)}/jobs?pay_transparency=true`,
      label: company.slug,
      context: { company },
    })),

  // A job the plugin cannot read is left out and counted, so that one odd record does not hide the
  // whole board.
  parse(body, context) {
    if (!isRecord(body) || !Array.isArray(body["jobs"])) throw unexpected('no "jobs" list');
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const entry of body["jobs"]) {
      const job = isRecord(entry) ? toJob(entry, context) : undefined;
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  descriptionRequest: (job) => {
    const nativeId = decodeURIComponent(job.id.slice(`${SOURCE}:`.length));
    return {
      url: `${API}${encodeURIComponent(job.board ?? "")}/jobs/${encodeURIComponent(nativeId)}`,
      label: job.board ?? job.id,
    };
  },

  parseDescription(body, job) {
    if (!isRecord(body)) throw unexpected("the job is no record");
    const id = nativeIdOf(body);
    if (id !== undefined && jobId(SOURCE, id) !== job.id) return undefined;
    const content = body["content"];
    if (typeof content !== "string") throw unexpected(`job ${job.id} has no "content" text`);
    return contentToText(content);
  },

  postingFromUrl,

  board: {
    fromUrl: boardFromUrl,
    caseInsensitive: false,
    slugHint: "the part after boards.greenhouse.io/",
  },
};
