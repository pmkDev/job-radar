import {
  JobRadarError,
  htmlToText,
  jobId,
  jobSummary,
  parseXml,
  xmlChild,
  xmlChildren,
  xmlText,
  type CompanyRef,
  type JobSummary,
  type ParseContext,
  type PostingRef,
  type SourcePlugin,
  type XmlElement,
} from "@job-radar/core";

const SOURCE = "personio";
const HOST_SUFFIX = /^([a-z0-9][a-z0-9-]*)\.jobs\.personio\.(de|com)$/i;
const REMOTE = /\bremote\b|home ?office|mobiles? arbeiten|anywhere/i;

/** The feed host of a company: a slug with a dot is a full host, any other slug a `.jobs.personio.de` subdomain. */
function hostOf(company: CompanyRef): string {
  return company.slug.includes(".") ? company.slug.toLowerCase() : `${company.slug}.jobs.personio.de`;
}

/** Whether the slug is a bare name or a Personio feed host; any other host is not requested. */
function isPersonioSlug(slug: string): boolean {
  return !slug.includes(".") || HOST_SUFFIX.test(slug);
}

/** `<slug>.jobs.personio.(de|com)/job/<id>[?query][#fragment]`. Hosts on other Personio domains are not recognized. */
function postingFromUrl(url: URL): PostingRef | undefined {
  const match = HOST_SUFFIX.exec(url.hostname);
  const [prefix, nativeId] = url.pathname.split("/").filter(Boolean);
  if (!match?.[1] || prefix !== "job" || !nativeId) return undefined;
  // A `.com` posting keeps its host, so that the runner does not ask the `.de` host about it.
  const slug = match[2]?.toLowerCase() === "com" ? url.hostname.toLowerCase() : match[1].toLowerCase();
  try {
    return { company: { slug }, nativeId: decodeURIComponent(nativeId) };
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
}

/** `<slug>.jobs.personio.(de|com)` with any path. A `.com` board keeps its host as slug, like a posting. */
function boardFromUrl(url: URL): CompanyRef | undefined {
  const match = HOST_SUFFIX.exec(url.hostname);
  if (!match?.[1]) return undefined;
  return { slug: match[2]?.toLowerCase() === "com" ? url.hostname.toLowerCase() : match[1].toLowerCase() };
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Personio response: ${detail}`);
}

/** The feed's positions, in the order of the feed. */
function feedPositions(body: unknown): XmlElement[] {
  if (typeof body !== "string") throw unexpected("the body is no text");
  const root = parseXml(body);
  if (root.name !== "workzag-jobs") throw unexpected(`the root element is <${root.name}>, not <workzag-jobs>`);
  return xmlChildren(root, "position");
}

function compensation(position: XmlElement): string | undefined {
  const info = xmlChild(position, "salaryInformation");
  if (!info) return undefined;
  const min = xmlText(info, "min");
  const max = xmlText(info, "max");
  const number = (value: string | undefined): string | undefined => {
    const parsed = value === undefined || value.trim() === "" ? NaN : Number(value);
    return Number.isFinite(parsed) ? `${parsed}` : undefined;
  };
  const low = number(min);
  const high = number(max);
  const amount = low && high && low !== high ? `${low}–${high}` : (low ?? high);
  if (!amount) return undefined;
  const currency = xmlText(info, "currencyCode") ?? xmlText(info, "currencySymbol");
  const period = xmlText(info, "type");
  return [currency, amount, period && `(${period})`].filter(Boolean).join(" ");
}

/** The job in `position`, or undefined when it lacks its id or title. */
function toJob(position: XmlElement, context: ParseContext): JobSummary | undefined {
  const nativeId = xmlText(position, "id");
  const title = xmlText(position, "name");
  if (!nativeId || !title) return undefined;
  const company = context.company ?? { slug: "" };
  const offices = [xmlText(position, "office"), ...xmlChildren(xmlChild(position, "additionalOffices"), "office").map((office) => office.text)];
  const remote = REMOTE.test(`${offices.join(" ")} ${title}`);
  return jobSummary({
    source: SOURCE,
    nativeId,
    company: company.name ?? (xmlText(position, "subcompany") || company.slug),
    title,
    url: xmlText(position, "applyUrl") || `https://${hostOf(company)}/job/${encodeURIComponent(nativeId)}`,
    department: xmlText(position, "department"),
    team: xmlText(position, "recruitingCategory"),
    employmentType: [xmlText(position, "employmentType"), xmlText(position, "schedule")].filter(Boolean).join(", "),
    locations: offices,
    workModel: remote ? "remote" : undefined,
    postedAt: xmlText(position, "createdAt"),
    compensation: compensation(position),
    board: company.slug,
  });
}

/**
 * Personio's public XML feed: one request per company returns its whole board, full texts included.
 * A board lives on `<slug>.jobs.personio.de`; the runner asks the `.com` host when the `.de` host does
 * not know the slug. Boards on newer Personio hosts (`*.app.personio.com`) are not supported yet. The
 * feed has no work model field, so a job is remote when its offices or title say so.
 */
export const personioPlugin: SourcePlugin = {
  id: SOURCE,
  label: "Personio",
  kind: "board",
  site: "https://www.personio.de",
  format: "xml",
  official: true,
  terms: { url: "https://developer.personio.de/docs/retrieving-open-job-positions" },
  credentials: [],

  skip: ({ companies = [] }) => {
    const other = companies.find(({ slug }) => !isPersonioSlug(slug));
    return other ? `"${other.slug}" is no Personio board: use the slug or a <slug>.jobs.personio.de host` : undefined;
  },

  requests: ({ companies = [] }) =>
    companies.map((company) => {
      const host = hostOf(company);
      return {
        url: `https://${host}/xml`,
        fallbacks: company.slug.includes(".") ? [] : [`https://${company.slug}.jobs.personio.com/xml`],
        label: company.slug,
        context: { company },
      };
    }),

  // A position the plugin cannot read is left out and counted, so that one odd entry does not hide the
  // whole board.
  parse(body, context) {
    const jobs: JobSummary[] = [];
    let dropped = 0;
    for (const position of feedPositions(body)) {
      const job = toJob(position, context);
      if (job) jobs.push(job);
      else dropped++;
    }
    return { jobs, dropped };
  },

  parseDescription(body, job) {
    const position = feedPositions(body).find((entry) => {
      const nativeId = xmlText(entry, "id");
      return nativeId !== undefined && jobId(SOURCE, nativeId) === job.id;
    });
    if (!position) return undefined;
    return xmlChildren(xmlChild(position, "jobDescriptions"), "jobDescription")
      .map((part) => [xmlText(part, "name"), htmlToText(xmlText(part, "value") ?? "")].filter(Boolean).join("\n"))
      .filter(Boolean)
      .join("\n\n");
  },

  postingFromUrl,

  board: {
    fromUrl: boardFromUrl,
    caseInsensitive: true,
    slugHint: "the part before .jobs.personio.de",
  },
};
