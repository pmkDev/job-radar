import { JobRadarError } from "../../core/errors.js";
import type { FetchContext, SourcePlugin } from "../../core/plugin.js";
import type { JobPosting } from "../../core/posting.js";

const POSTING_HOST = "jobs.ashbyhq.com";
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/";

interface AshbyPostingUrl {
  slug: string;
  postingId: string;
}

/** `jobs.ashbyhq.com/<slug>/<posting-id>[/anything][?query][#fragment]` */
function parsePostingUrl(url: URL): AshbyPostingUrl | undefined {
  if (url.hostname !== POSTING_HOST) return undefined;
  const [slug, postingId] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (!slug || !postingId) return undefined;
  return { slug, postingId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Unexpected Ashby response: ${detail}`);
}

function text(record: Record<string, unknown>, field: string): string {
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
    title: text(record, "title"),
    company: slug,
    location: text(record, "location"),
    descriptionText: text(record, "descriptionPlain"),
    ...(summary ? { compensation: { summary } } : {}),
    postingUrl: text(record, "jobUrl"),
    applyUrl: text(record, "applyUrl"),
    source: "ashby",
  };
}

async function fetchPosting(url: URL, context: FetchContext): Promise<JobPosting> {
  const parsed = parsePostingUrl(url);
  if (!parsed) throw new JobRadarError("UNSUPPORTED_URL", `Not an Ashby posting URL: ${url.href}`);
  const response = await context.fetch(
    `${BOARD_API}${encodeURIComponent(parsed.slug)}?includeCompensation=true`,
  );
  const board: unknown = await response.json();
  if (!isRecord(board) || !Array.isArray(board["jobs"])) throw unexpected('no "jobs" list');
  const match = board["jobs"].find(
    (job): job is Record<string, unknown> => isRecord(job) && job["id"] === parsed.postingId,
  );
  if (!match) throw unexpected("posting not on the board");
  return toPosting(match, parsed.slug);
}

export const ashbyPlugin: SourcePlugin = {
  name: "ashby",
  canHandle: (url) => parsePostingUrl(url) !== undefined,
  fetchPosting,
};
