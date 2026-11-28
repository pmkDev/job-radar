import { JobRadarError } from "../../core/errors.js";
import type { FetchContext, SourcePlugin } from "../../core/plugin.js";
import type { JobPosting } from "../../core/posting.js";

const SOURCE = "ashby";
const POSTING_HOST = "jobs.ashbyhq.com";
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/";

interface AshbyPostingUrl {
  slug: string;
  postingId: string;
}

/** `jobs.ashbyhq.com/<slug>/<posting-id>[/anything][?query][#fragment]` */
function parsePostingUrl(url: URL): AshbyPostingUrl | undefined {
  if (url.hostname !== POSTING_HOST) return undefined;
  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined; // malformed percent-encoding: not a posting URL we understand
  }
  const [slug, postingId] = segments;
  if (!slug || !postingId) return undefined;
  return { slug, postingId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Ashby response: ${detail}`);
}

function requiredString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string") throw unexpected(`posting field "${field}" is not a string`);
  return value;
}

function compensationSummary(record: Record<string, unknown>): string | undefined {
  const compensation = record["compensation"];
  if (!isRecord(compensation)) return undefined;
  const summary = compensation["compensationTierSummary"];
  return typeof summary === "string" && summary.trim() ? summary : undefined;
}

function toPosting(record: Record<string, unknown>, slug: string): JobPosting {
  const summary = compensationSummary(record);
  return {
    title: requiredString(record, "title"),
    company: slug,
    location: requiredString(record, "location"),
    descriptionText: requiredString(record, "descriptionPlain"),
    ...(summary ? { compensation: { summary } } : {}),
    postingUrl: requiredString(record, "jobUrl"),
    applyUrl: requiredString(record, "applyUrl"),
    source: SOURCE,
  };
}

/** One request for the company's whole board; every failure becomes a JobRadarError. */
async function loadBoard(slug: string, context: FetchContext): Promise<unknown> {
  let response: Response;
  try {
    response = await context.fetch(
      `${BOARD_API}${encodeURIComponent(slug)}?includeCompensation=true`,
    );
  } catch (error) {
    throw new JobRadarError("NETWORK", `Could not reach Ashby: ${String(error)}`);
  }
  if (response.status === 404) {
    throw new JobRadarError("BOARD_NOT_FOUND", `No Ashby job board for company "${slug}"`);
  }
  if (!response.ok) {
    throw new JobRadarError("NETWORK", `Ashby answered with HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw unexpected("body is not JSON");
  }
}

async function fetchPosting(url: URL, context: FetchContext): Promise<JobPosting> {
  const parsed = parsePostingUrl(url);
  if (!parsed) throw new JobRadarError("UNSUPPORTED_URL", `Not an Ashby posting URL: ${url.href}`);
  const board = await loadBoard(parsed.slug, context);
  if (!isRecord(board) || !Array.isArray(board["jobs"])) throw unexpected('no "jobs" list');
  const match = board["jobs"].find(
    (job): job is Record<string, unknown> => isRecord(job) && job["id"] === parsed.postingId,
  );
  if (!match) throw unexpected("posting not on the board");
  return toPosting(match, parsed.slug);
}

export const ashbyPlugin: SourcePlugin = {
  name: SOURCE,
  canHandle: (url) => parsePostingUrl(url) !== undefined,
  fetchPosting,
};
