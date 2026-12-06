import {
  JobRadarError,
  jobId,
  jobSummary,
  type JobSummary,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
} from "@job-radar/core";

const SOURCE = "lever";
const POSTING_HOSTS: ReadonlySet<string> = new Set(["jobs.lever.co", "jobs.eu.lever.co"]);
const US_API = "https://api.lever.co/v0/postings/";
const EU_API = "https://api.eu.lever.co/v0/postings/";

/** `jobs.lever.co/<slug>/<posting-id>[/apply][?query][#fragment]`, also on the EU host. */
function postingFromUrl(url: URL): PostingRef | undefined {
  if (!POSTING_HOSTS.has(url.hostname)) return undefined;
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
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Lever response: ${detail}`);
}

function optionalString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : undefined;
}

/** The board's entries, including those that are no record. */
function boardEntries(body: unknown): unknown[] {
  if (!Array.isArray(body)) throw unexpected("the board is no list");
  return body;
}

/** The board's job records by job id, built once per response body. */
const recordIndex = new WeakMap<object, Map<string, Record<string, unknown>>>();

function recordsById(body: unknown): Map<string, Record<string, unknown>> {
  const known = isRecord(body) || Array.isArray(body) ? recordIndex.get(body) : undefined;
  if (known) return known;
  const index = new Map<string, Record<string, unknown>>();
  for (const entry of boardEntries(body)) {
    const nativeId = isRecord(entry) ? entry["id"] : undefined;
    if (typeof nativeId === "string" && !index.has(jobId(SOURCE, nativeId))) {
      index.set(jobId(SOURCE, nativeId), entry as Record<string, unknown>);
    }
  }
  recordIndex.set(body as object, index);
  return index;
}

/** `createdAt` is a Unix time in milliseconds. */
function postedAt(record: Record<string, unknown>): string | undefined {
  const millis = record["createdAt"];
  if (typeof millis !== "number" || !Number.isFinite(millis)) return undefined;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function compensation(record: Record<string, unknown>): string | undefined {
  const range = record["salaryRange"];
  if (isRecord(range) && typeof range["min"] === "number" && typeof range["max"] === "number") {
    const currency = optionalString(range, "currency");
    const interval = optionalString(range, "interval");
    const unit = interval === undefined ? undefined : (/^per-(\w+)/.exec(interval)?.[1] ?? interval);
    const amount = range["min"] === range["max"] ? `${range["min"]}` : `${range["min"]}–${range["max"]}`;
    return [currency, amount, unit && (interval?.startsWith("per-") ? `per ${unit}` : `(${unit})`)].filter(Boolean).join(" ");
  }
  return optionalString(record, "salaryDescriptionPlain");
}

/** The job in `record`, or undefined when it lacks its id, title or URL. */
function toJob(record: Record<string, unknown>, context: ParseContext): JobSummary | undefined {
  const nativeId = optionalString(record, "id");
  const title = optionalString(record, "text");
  const url = optionalString(record, "hostedUrl");
  if (!nativeId || !title || !url) return undefined;
  const slug = context.company?.slug ?? "";
  const categories = isRecord(record["categories"]) ? record["categories"] : {};
  const all = categories["allLocations"];
  const locations = Array.isArray(all) && all.length > 0 ? all : [categories["location"]];
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: context.company?.name ?? slug,
    title,
    url,
    department: optionalString(categories, "department"),
    team: optionalString(categories, "team"),
    employmentType: optionalString(categories, "commitment"),
    locations: locations.map((place) => (typeof place === "string" ? place : undefined)),
    workModel: optionalString(record, "workplaceType"),
    postedAt: postedAt(record),
    compensation: compensation(record),
    board: slug,
  });
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

/** The text of a snippet of list HTML: one line per list item, tags and common entities removed. */
function htmlToText(html: string): string {
  return html
    .replace(/<\/(li|p|div|h[1-6]|ul|ol)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
      if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? match;
      const point = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      const surrogate = point >= 0xd800 && point <= 0xdfff;
      return point > 0 && point <= 0x10ffff && !surrogate ? String.fromCodePoint(point) : match;
    })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function listSections(record: Record<string, unknown>): string[] {
  const lists = record["lists"];
  if (!Array.isArray(lists)) return [];
  return lists.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const heading = optionalString(entry, "text");
    const content = htmlToText(optionalString(entry, "content") ?? "");
    return [[heading, content].filter(Boolean).join("\n")].filter(Boolean);
  });
}

/**
 * Lever's public Postings API: one request per company returns its whole board, full texts included.
 * A board lives on the US or the EU host; the runner asks the US host first and the EU host when the
 * US host does not know the slug.
 */
export const leverPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Lever",
  kind: "board",
  site: "https://www.lever.co",
  format: "json",
  official: true,
  terms: { url: "https://github.com/lever/postings-api" },
  credentials: [],

  requests: ({ companies = [] }) =>
    companies.map((company) => {
      const slug = encodeURIComponent(company.slug);
      return {
        url: `${US_API}${slug}?mode=json`,
        fallbacks: [`${EU_API}${slug}?mode=json`],
        label: company.slug,
        context: { company },
      };
    }),

  // A job the plugin cannot read is left out and counted, so that one odd record does not hide the
  // whole board.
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

  parseDescription(body, job) {
    const record = recordsById(body).get(job.id);
    if (!record) return undefined;
    const description = record["descriptionPlain"];
    if (typeof description !== "string") throw unexpected(`job ${job.id} has no "descriptionPlain" text`);
    return [description, ...listSections(record), optionalString(record, "additionalPlain")]
      .filter((part): part is string => Boolean(part))
      .join("\n\n");
  },

  postingFromUrl,
};
