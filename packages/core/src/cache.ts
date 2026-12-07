import type { SourcePlugin, SourceRequest } from "./plugin.js";
import { WORK_MODELS, type JobSummary } from "./posting.js";

/**
 * Where the runner keeps its cache entries: text values by text key. Implementations: a memory
 * store (`memoryCacheStore`), files in Node (`fileCacheStore` from `@job-radar/core/node`) and
 * IndexedDB in browsers (`indexedDbCacheStore` of the web app). A store may fail; the runner then
 * carries on without a cache.
 */
export interface CacheStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  /**
   * Removes every entry whose value `isExpired` answers true for. Optional: a store without it
   * never loses entries. Keys may be unknown to a store that hashes them, so the decision is made on values.
   */
  prune?(isExpired: (value: string) => boolean): Promise<void>;
}

/**
 * `stale`: no request within the freshness window, a conditional request after it. `force`: ignore
 * the window, still revalidate. `cached`: answer from the cache only, without network.
 */
export type CacheMode = "stale" | "force" | "cached";

export interface CacheOptions {
  store: CacheStore;
  /** Defaults to `stale`. */
  mode?: CacheMode;
  /** Freshness window in milliseconds by plugin id; defaults to `DEFAULT_FRESHNESS_MS` by kind. */
  freshnessMs?: Readonly<Record<string, number>>;
  /** The current time in milliseconds; defaults to `Date.now`. */
  now?: () => number;
  /** How long a job's full text counts as fresh, in milliseconds; defaults to `DESCRIPTION_TTL_MS`. */
  descriptionTtlMs?: number;
  /**
   * How long an entry, a listing page or a full text, is kept after the source last sent or
   * confirmed it, in milliseconds; defaults to `DEFAULT_RETENTION_MS`. `runSources` and `resolveWith`
   * remove older entries before they start, except in mode `cached`, which only reads. An entry
   * past its window but within the retention is revalidated, not downloaded again.
   */
  retentionMs?: number;
}

const HOUR_MS = 3_600_000;

/** How long an entry counts as fresh, by kind of source. */
export const DEFAULT_FRESHNESS_MS: Readonly<Record<SourcePlugin["kind"], number>> = {
  board: 6 * HOUR_MS,
  aggregator: 2 * HOUR_MS,
};

/** How long a job's full text counts as fresh, unless the job's change stamp changes first: 30 days. */
export const DESCRIPTION_TTL_MS = 30 * 24 * HOUR_MS;

/** How long a listing entry is kept by default: 30 days. */
export const DEFAULT_RETENTION_MS = 30 * 24 * HOUR_MS;

/** A store in memory, for tests and as a fallback where no persistent storage exists. */
export function memoryCacheStore(): CacheStore {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value);
    },
    prune: async (isExpired) => {
      for (const [key, value] of values) if (isExpired(value)) values.delete(key);
    },
  };
}

/** A store that turns its first error into "no cache" for the rest of its life. */
export function guardedStore(store: CacheStore): CacheStore {
  let broken = false;
  return {
    async get(key) {
      if (broken) return undefined;
      try {
        return await store.get(key);
      } catch {
        broken = true;
        return undefined;
      }
    },
    async set(key, value) {
      if (broken) return;
      try {
        await store.set(key, value);
      } catch {
        broken = true;
      }
    },
    // Housekeeping only: a store that cannot prune can still be read and written.
    ...(store.prune && {
      async prune(isExpired: (value: string) => boolean) {
        if (broken) return;
        try {
          await store.prune?.(isExpired);
        } catch {
          // Entries stay until the next run.
        }
      },
    }),
  };
}

/** A follow-up request as the cache keeps it: without headers, which may hold keys. */
export type StoredRequest = Omit<SourceRequest, "headers">;

/** The normalized result of one request. Raw responses and request headers are never stored. */
export interface CacheEntry {
  /** When the source last sent or confirmed this result, in milliseconds. */
  fetchedAt: number;
  etag?: string;
  lastModified?: string;
  /** The URL that answered, which may be one of the request's fallbacks. */
  url: string;
  jobs: JobSummary[];
  /** Items the plugin could not read and left out. */
  dropped: number;
  next?: StoredRequest;
  /** Bytes the transport received for the response. */
  bytes: number;
}

const ENTRY_VERSION = 1;

/** The parse context as the key sees it: a company by its slug only, so its display name does not split the cache. */
function identityOf(context: SourceRequest["context"]): object {
  if (!context?.company) return context ?? {};
  return { ...context, company: { slug: context.company.slug } };
}

/**
 * The cache key of a request: source, method, URL, body and parse context, never headers. The
 * context names a company by its slug, not its display name, so a run that knows the name and a
 * posting resolved from a URL that does not share their entries.
 */
export function cacheKey(plugin: SourcePlugin, request: SourceRequest): string {
  return JSON.stringify([
    ENTRY_VERSION,
    plugin.id,
    request.method ?? "GET",
    request.url,
    request.body ?? null,
    identityOf(request.context),
  ]);
}

/** `request` without its headers. */
export function storedRequest(request: SourceRequest): StoredRequest {
  const { headers: _headers, ...rest } = request;
  return rest;
}

export function serializeEntry(entry: CacheEntry): string {
  return JSON.stringify({ version: ENTRY_VERSION, ...entry });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptional(value: unknown, type: "string" | "number"): boolean {
  return value === undefined || typeof value === type;
}

const OPTIONAL_JOB_TEXT = ["department", "team", "employmentType", "postedOn", "compensation", "board", "changeStamp"];

/** Whether untrusted data (a cache entry, a snapshot file) is a job summary with every field of the right type. */
export function isJobSummary(value: unknown): value is JobSummary {
  if (!isRecord(value)) return false;
  const { id, source, company, title, url, locations, workModel, remote } = value;
  return (
    [id, source, company, title, url].every((field) => typeof field === "string") &&
    Array.isArray(locations) &&
    locations.every((place) => typeof place === "string") &&
    WORK_MODELS.some((model) => model === workModel) &&
    typeof remote === "boolean" &&
    OPTIONAL_JOB_TEXT.every((field) => isOptional(value[field], "string"))
  );
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((field) => typeof field === "string");
}

function isStoredRequest(value: unknown): value is StoredRequest {
  if (!isRecord(value)) return false;
  const { url, method, body, fallbacks, label, context } = value;
  return (
    typeof url === "string" &&
    (method === undefined || method === "GET" || method === "POST") &&
    isOptional(body, "string") &&
    isOptional(label, "string") &&
    (fallbacks === undefined || (Array.isArray(fallbacks) && fallbacks.every((entry) => typeof entry === "string"))) &&
    (context === undefined ||
      (isRecord(context) && (context["company"] === undefined || isStringRecord(context["company"]))))
  );
}

/** The entry stored as `text`, or undefined when it is unreadable or from another format version. */
export function parseEntry(text: string): CacheEntry | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value["version"] !== ENTRY_VERSION) return undefined;
  const { fetchedAt, etag, lastModified, url, jobs, dropped, next, bytes } = value;
  const valid =
    typeof fetchedAt === "number" &&
    Number.isFinite(fetchedAt) &&
    isOptional(etag, "string") &&
    isOptional(lastModified, "string") &&
    typeof url === "string" &&
    Array.isArray(jobs) &&
    jobs.every(isJobSummary) &&
    typeof dropped === "number" &&
    (next === undefined || isStoredRequest(next)) &&
    typeof bytes === "number";
  if (!valid) return undefined;
  return {
    fetchedAt,
    ...(typeof etag === "string" ? { etag } : {}),
    ...(typeof lastModified === "string" ? { lastModified } : {}),
    url,
    jobs,
    dropped,
    ...(next === undefined ? {} : { next }),
    bytes,
  };
}

/** A job's full text as the description cache keeps it. */
export interface DescriptionEntry {
  /** When the text was loaded, in milliseconds. */
  fetchedAt: number;
  /** The job's change stamp when the text was loaded. */
  changeStamp?: string;
  text: string;
}

/** The description cache key of a job: its id, never anything from its request. */
export function descriptionKey(job: JobSummary): string {
  return JSON.stringify([ENTRY_VERSION, "description", job.id]);
}

export function serializeDescription(entry: DescriptionEntry): string {
  return JSON.stringify({ version: ENTRY_VERSION, ...entry });
}

/** The full text stored as `text`, or undefined when it is missing, unreadable or from another format version. */
export function parseDescriptionEntry(text: string | undefined): DescriptionEntry | undefined {
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value["version"] !== ENTRY_VERSION) return undefined;
  const { fetchedAt, changeStamp, text: description } = value;
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt) || !isOptional(changeStamp, "string")) return undefined;
  if (typeof description !== "string") return undefined;
  return { fetchedAt, ...(typeof changeStamp === "string" ? { changeStamp } : {}), text: description };
}

/**
 * Whether `value` is an entry of this format version that was last sent or confirmed `retentionMs`
 * ago or earlier, or text that is not JSON at all. Entries of another format version are left to the
 * program that wrote them, which may share the directory.
 */
function isExpiredValue(value: string, now: number, retentionMs: number): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return true;
  }
  if (!isRecord(parsed) || parsed["version"] !== ENTRY_VERSION) return false;
  const { fetchedAt } = parsed;
  return typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt) || now - fetchedAt >= retentionMs;
}

/**
 * Removes the entries of `options.store` that are older than `retentionMs`, listing entries and full
 * texts alike, and text that is not JSON. Housekeeping: a store that fails here keeps working.
 * `options.store` should already be guarded.
 */
export async function pruneExpired(options: CacheOptions): Promise<void> {
  const now = (options.now ?? Date.now)();
  const retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
  await options.store.prune?.((value) => isExpiredValue(value, now, retentionMs));
}
