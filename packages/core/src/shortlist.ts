import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { fieldParser, type Fields } from "./field-parser.js";
import { HARD_CONDITIONS, type HardCondition, type RankableJob } from "./hard-filters.js";
import type { ProfileVariant } from "./profile.js";
import { labelOfScore, MATCH_LABELS, type MatchLabel } from "./prompts/reranking.js";
import { rankJobs, type RankOptions, type TextMissingReason } from "./rank-jobs.js";
import type { MatchSource, NoRerankerReason } from "./rerank.js";

/** The version of the stored shortlist format; raised when the format changes, so that an older entry reads as none. */
export const SHORTLIST_SCHEMA_VERSION = 1;

/** How many postings a shortlist holds unless `size` says otherwise. */
export const DEFAULT_SHORTLIST_SIZE = 50;

/** One row of a shortlist: the posting as the run saw it, so that the list can be shown again when the posting is not loaded any more. */
export interface ShortlistEntry {
  postingId: string;
  company: string;
  title: string;
  locations: string[];
  /** The original posting URL. */
  url: string;
  /** 0 to 100, a whole number. */
  score: number;
  label: MatchLabel;
  /** Where score and label come from: the reranker, or the rank in the fused ranking (the fallback rule). */
  source: MatchSource;
  /** Set when the posting needed a full text and has none; it is listed, never hidden. */
  textMissing?: TextMissingReason;
  /** The hard conditions the posting could not be judged on (language, salary, ...); the posting is kept. Missing when none stayed unknown, and in entries stored before this field existed. */
  unknownConditions?: HardCondition[];
  /** The rank of the posting in the BM25 ranking and in the dense ranking the fusion read (1 is best); missing when that stage did not rank it or did not run. Kept for the dataset hints. */
  lexicalRank?: number;
  denseRank?: number;
}

/** The last shortlist of one role variant. */
export interface Shortlist {
  schemaVersion: typeof SHORTLIST_SCHEMA_VERSION;
  variantId: string;
  /** When the run finished, an ISO 8601 timestamp. */
  computedAt: string;
  /** The profile's version the run used. */
  profileVersion: number;
  /** How many postings went into the run, and how many of them passed the hard filters. */
  considered: number;
  passedFilters: number;
  /** False when no reranker scored the postings: scores and labels then follow the rank, and the list says so. */
  reranker: boolean;
  /** Why no reranker ran; set when `reranker` is false. */
  noRerankerReason?: NoRerankerReason;
  /** Set when the user declined the cost estimate of the embeddings: the dense stage did not run, and the order comes from the other stages. */
  embeddingDeclined?: true;
  /** How many reranking requests failed; the postings of a failed request carry a rank score. */
  failedBatches: number;
  /** The top of the ranking, best score first. */
  entries: ShortlistEntry[];
}

export interface ShortlistOptions extends Omit<RankOptions, "stages"> {
  /** How many postings the list holds, a whole number of 1 or more; `DEFAULT_SHORTLIST_SIZE` (50) by default. */
  size?: number;
  /** The profile's `profileVersion`, kept with the result. */
  profileVersion: number;
  /** The clock for `computedAt`, in milliseconds; `Date.now` by default. */
  now?: () => number;
}

function checkSize(size: number): number {
  if (!Number.isInteger(size) || size < 1) throw new JobRadarError("INVALID_CONFIG", `The shortlist size must be a whole number of 1 or more, not ${size}`);
  return size;
}

/**
 * Runs the whole matching pipeline for one variant on `jobs` (hard filters, the full-text load, BM25, dense retrieval,
 * fusion and reranking, in this order; a stage without options does not run) and returns the top of the ranking with a
 * score from 0 to 100 and a label for every posting. The reranking stage always runs: without a reranker (`rerank`
 * left out) score and label follow the rank, which the result says (`reranker: false`). A posting that needed a full
 * text and has none stays on the list and says so (`textMissing`). Entries are ordered by score, best first; equal
 * scores keep the order of the ranking. Aborting `signal` fails with `CANCELLED` and returns nothing. A failing stage
 * rejects with its own `JobRadarError`.
 */
export async function computeShortlist(jobs: readonly RankableJob[], variant: ProfileVariant, options: ShortlistOptions): Promise<Shortlist> {
  const size = checkSize(options.size ?? DEFAULT_SHORTLIST_SIZE);
  const { size: _size, profileVersion, now = Date.now, rerank, ...rank } = options;
  const result = await rankJobs(jobs, variant, { ...rank, rerank: rerank ?? {} });
  const entries = result.jobs
    .map(({ job, match, textMissing, fused, unknownConditions }, position) => ({ job, match, textMissing, fused, unknownConditions, position }))
    .sort((a, z) => (z.match?.score ?? 0) - (a.match?.score ?? 0) || a.position - z.position)
    .slice(0, size)
    .map(({ job, match, textMissing, fused, unknownConditions }): ShortlistEntry => {
      const score = match?.score ?? 0;
      return {
        postingId: job.id,
        company: job.company,
        title: job.title,
        locations: [...job.locations],
        url: job.url,
        score,
        label: match?.label ?? labelOfScore(score),
        source: match?.source ?? "fallback-rule",
        ...(textMissing === undefined ? {} : { textMissing }),
        ...(unknownConditions.length === 0 ? {} : { unknownConditions: [...unknownConditions] }),
        ...(fused?.lexicalRank === undefined ? {} : { lexicalRank: fused.lexicalRank }),
        ...(fused?.denseRank === undefined ? {} : { denseRank: fused.denseRank }),
      };
    });
  const hardFilters = result.stages.find(({ stage }) => stage === "hard-filters");
  const { reranking } = result;
  return {
    schemaVersion: SHORTLIST_SCHEMA_VERSION,
    variantId: variant.id,
    computedAt: new Date(now()).toISOString(),
    profileVersion,
    considered: jobs.length,
    passedFilters: hardFilters?.kept ?? jobs.length,
    reranker: reranking?.reranker ?? false,
    ...(reranking?.reranker === false && reranking.reason !== undefined ? { noRerankerReason: reranking.reason } : {}),
    ...(result.stages.some(({ stage, declined }) => stage === "dense" && declined === true) ? { embeddingDeclined: true as const } : {}),
    failedBatches: reranking?.failedBatches ?? 0,
    entries,
  };
}

const parser = fieldParser("INVALID_CONFIG", "shortlist");
const { invalid, objectAt, textAt, schemaVersionAt } = parser;

function wholeNumberAt(where: string, fields: Fields, name: string, max = Number.MAX_SAFE_INTEGER): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) throw invalid(`${where}.${name}`, "expected a whole number");
  return value;
}

const TEXT_MISSING: readonly TextMissingReason[] = ["over-limit", "load-failed", "replaced"];
const NO_RERANKER: readonly NoRerankerReason[] = ["no-reranker", "unsupported-provider", "declined"];
const SOURCES: readonly MatchSource[] = ["reranker", "fallback-rule"];

function parseEntry(where: string, value: unknown): ShortlistEntry {
  const fields = objectAt(where, value, ["postingId", "company", "title", "locations", "url", "score", "label", "source", "textMissing", "unknownConditions", "lexicalRank", "denseRank"]);
  const locations = fields["locations"];
  if (!Array.isArray(locations) || locations.some((location) => typeof location !== "string")) throw invalid(`${where}.locations`, "expected a list of texts");
  const score = wholeNumberAt(where, fields, "score", 100);
  const label = MATCH_LABELS.find((allowed) => allowed === fields["label"]);
  if (label === undefined || label !== labelOfScore(score)) throw invalid(`${where}.label`, "expected the label of the score");
  const source = SOURCES.find((allowed) => allowed === fields["source"]);
  if (source === undefined) throw invalid(`${where}.source`, `expected one of ${SOURCES.join(", ")}`);
  const missing = fields["textMissing"] === undefined ? undefined : TEXT_MISSING.find((allowed) => allowed === fields["textMissing"]);
  if (fields["textMissing"] !== undefined && missing === undefined) throw invalid(`${where}.textMissing`, `expected one of ${TEXT_MISSING.join(", ")}`);
  const unknownAt = fields["unknownConditions"];
  if (unknownAt !== undefined && (!Array.isArray(unknownAt) || unknownAt.length === 0 || unknownAt.some((condition) => !HARD_CONDITIONS.includes(condition as HardCondition)))) {
    throw invalid(`${where}.unknownConditions`, `expected a list of ${HARD_CONDITIONS.join(", ")}`);
  }
  const rankAt = (name: "lexicalRank" | "denseRank"): { [key in typeof name]?: number } => {
    if (fields[name] === undefined) return {};
    const rank = wholeNumberAt(where, fields, name);
    if (rank < 1) throw invalid(`${where}.${name}`, "expected a rank from 1");
    return { [name]: rank };
  };
  return {
    postingId: textAt(where, fields, "postingId"),
    company: textAt(where, fields, "company", { empty: true }),
    title: textAt(where, fields, "title", { empty: true }),
    locations: locations as string[],
    url: textAt(where, fields, "url", { empty: true }),
    score,
    label,
    source,
    ...(missing === undefined ? {} : { textMissing: missing }),
    ...(unknownAt === undefined ? {} : { unknownConditions: [...(unknownAt as HardCondition[])] }),
    ...rankAt("lexicalRank"),
    ...rankAt("denseRank"),
  };
}

/** A shortlist from untrusted data (a stored entry). Throws `INVALID_CONFIG` with a message that names the field at fault. */
export function parseShortlist(value: unknown): Shortlist {
  const where = "shortlist";
  const fields = objectAt(where, value, ["schemaVersion", "variantId", "computedAt", "profileVersion", "considered", "passedFilters", "reranker", "noRerankerReason", "embeddingDeclined", "failedBatches", "entries"]);
  schemaVersionAt(where, fields, SHORTLIST_SCHEMA_VERSION);
  const computedAt = textAt(where, fields, "computedAt");
  if (Number.isNaN(Date.parse(computedAt))) throw invalid(`${where}.computedAt`, "expected a timestamp");
  if (typeof fields["reranker"] !== "boolean") throw invalid(`${where}.reranker`, "expected true or false");
  const reason = fields["noRerankerReason"] === undefined ? undefined : NO_RERANKER.find((allowed) => allowed === fields["noRerankerReason"]);
  if (fields["noRerankerReason"] !== undefined && reason === undefined) throw invalid(`${where}.noRerankerReason`, `expected one of ${NO_RERANKER.join(", ")}`);
  if (fields["embeddingDeclined"] !== undefined && fields["embeddingDeclined"] !== true) throw invalid(`${where}.embeddingDeclined`, "expected true");
  const entries = fields["entries"];
  if (!Array.isArray(entries)) throw invalid(`${where}.entries`, "expected a list");
  return {
    schemaVersion: SHORTLIST_SCHEMA_VERSION,
    variantId: textAt(where, fields, "variantId"),
    computedAt,
    profileVersion: wholeNumberAt(where, fields, "profileVersion"),
    considered: wholeNumberAt(where, fields, "considered"),
    passedFilters: wholeNumberAt(where, fields, "passedFilters"),
    reranker: fields["reranker"],
    ...(reason === undefined ? {} : { noRerankerReason: reason }),
    ...(fields["embeddingDeclined"] === true ? { embeddingDeclined: true as const } : {}),
    failedBatches: wholeNumberAt(where, fields, "failedBatches"),
    entries: entries.map((entry, index) => parseEntry(`${where}.entries[${index}]`, entry)),
  };
}

/**
 * Where the last shortlist of each variant is kept, so that it is there on the next visit. It is a result that can be
 * computed again, so it is no part of a data export. Rejects with a `JobRadarError` when the storage fails.
 */
export interface ShortlistStore {
  /** The stored shortlist of the variant; undefined when there is none or the stored value cannot be read (a damaged entry, another format version). */
  get(variantId: string): Promise<Shortlist | undefined>;
  /** Keeps the shortlist in place of the variant's earlier one. */
  put(shortlist: Shortlist): Promise<void>;
}

/** The shortlist store on a document store; each variant is one document, so that a run for one variant never touches another's list. */
export function shortlistStoreOn(documents: DocumentStore): ShortlistStore {
  const documentId = (variantId: string) => encodeURIComponent(variantId);
  return {
    async get(variantId) {
      const stored = await documents.get(documentId(variantId));
      if (stored === undefined) return undefined;
      try {
        const shortlist = parseShortlist(stored);
        return shortlist.variantId === variantId ? shortlist : undefined;
      } catch (error) {
        if (error instanceof JobRadarError && error.code === "INVALID_CONFIG") return undefined;
        throw error;
      }
    },
    async put(shortlist) {
      const valid = parseShortlist(shortlist);
      await documents.put(documentId(valid.variantId), valid);
    },
  };
}
