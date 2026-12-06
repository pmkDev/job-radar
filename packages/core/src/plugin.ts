import type { JobSummary } from "./posting.js";
import type { RegionDefinition } from "./regions.js";

/** A company on a board system, as the user configures it. */
export interface CompanyRef {
  slug: string;
  /** Display name; the slug is shown when it is missing. */
  name?: string;
}

/** What a plugin needs to turn one response into jobs, carried along with its request. */
export interface ParseContext {
  company?: CompanyRef;
}

/** A request a plugin asks the runner to send. */
export interface SourceRequest {
  url: string;
  method?: "GET" | "POST";
  headers?: Readonly<Record<string, string>>;
  body?: string;
  /** Tried in order when the previous URL answers 404 (for example a second regional host). */
  fallbacks?: readonly string[];
  /** Names the request in statuses and errors, for example the company slug. */
  label?: string;
  context?: ParseContext;
}

/** The jobs in one response. */
export interface ParsedPage {
  jobs: JobSummary[];
  /** Items in the response the plugin could not read and left out; counted in the source status. */
  dropped?: number;
}

/** Optional settings of one source; every source takes the same ones. */
export interface SourceSettings {
  /** Most pages per request chain; a whole number of at least 1. */
  maxPages?: number;
  /** Only jobs published within this many days; a whole number of at least 0 (0: today only). */
  maxAgeDays?: number;
}

/** A plugin's default and upper bound for one setting. */
export interface SettingLimit {
  /** Applies when the configuration leaves the setting out. */
  default?: number;
  /** The largest value the source allows; a larger configured value is a configuration error. */
  max?: number;
}

/** What the user configured for one source. */
export interface SourceConfig {
  companies?: readonly CompanyRef[];
  searchTerms?: readonly string[];
  /**
   * The source's settings. The runner hands the plugin the resolved values: the configured ones, or
   * the plugin's defaults.
   */
  settings?: SourceSettings;
  /**
   * The region of the run, set by the runner from its `region` option (a value given here is
   * replaced). A plugin translates a generic region (see `genericRegionId`) into its own request
   * parameters where the source can filter by place, and asks without such a filter otherwise; the
   * runner's region filter applies either way.
   */
  region?: RegionDefinition;
  /** Credential values by credential id. Used in request headers only. */
  credentials?: Readonly<Record<string, string>>;
}

/** A key or token a source needs or accepts. */
export interface CredentialSpec {
  id: string;
  label: string;
  /** The environment variable the CLI and MCP server read it from. */
  envVar: string;
  required: boolean;
  /** Where to get it. */
  howToGetUrl: string;
  hint: string;
}

export interface SourceTerms {
  url: string;
  /** Present where the source asks to be named and linked. */
  attribution?: { text: string; url: string };
}

/** The company and native posting id a posting URL points to. */
export interface PostingRef {
  company: CompanyRef;
  nativeId: string;
}

/** What a board system offers for finding a company on it. */
export interface BoardSupport {
  /** The company a board or posting URL of this system points to; undefined for any other URL. */
  fromUrl(url: URL): CompanyRef | undefined;
  /** Whether the system treats upper and lower case in a slug alike, so that one spelling is enough to probe. */
  caseInsensitive: boolean;
  /** Where to find the slug, for a form field (for example "the part after jobs.lever.co/"). */
  slugHint: string;
  /** The number of open jobs in a listing response, when the first page does not hold them all. */
  countJobs?(body: unknown): number;
}

/**
 * One job source. A plugin is pure: it builds requests and parses responses, and the runner sends
 * the requests. A response body reaches the plugin as parsed JSON for format `json` and as text for
 * format `xml`. Parse functions throw a `JobRadarError` with code `UNEXPECTED_RESPONSE` for a
 * response they cannot read. Any other error a plugin throws is reported as `PLUGIN_ERROR`.
 */
export interface SourcePlugin {
  id: string;
  label: string;
  kind: "board" | "aggregator";
  /** The source's home page. */
  site: string;
  format: "json" | "xml";
  official: boolean;
  /**
   * Whether the source lets browsers call it from other sites (CORS). Defaults to true. A source
   * without it runs in Node and through the artifact's desktop transport, not in a browser.
   */
  cors?: boolean;
  terms: SourceTerms;
  credentials: readonly CredentialSpec[];
  /**
   * Defaults and bounds of the settings. The runner reads at most `maxPages` pages per request chain
   * (the plugin's default, else the run's limit) and leaves out jobs older than `maxAgeDays`; a
   * source that can filter by age also puts the resolved value into its requests.
   */
  settings?: { readonly maxPages?: SettingLimit; readonly maxAgeDays?: SettingLimit };

  /** The first request per company or search term. */
  requests(config: SourceConfig): readonly SourceRequest[];
  /** The jobs in one response, and how many items in it the plugin could not read. */
  parse(body: unknown, context: ParseContext): ParsedPage;
  /** The follow-up request for the next page, if there is one. `page` counts from 1. */
  next?(body: unknown, request: SourceRequest, page: number): SourceRequest | undefined;
  /** False for a job outside the configured region. */
  keep?(job: JobSummary, config: SourceConfig): boolean;
  /** Why the source cannot run with this configuration, for example a missing key. */
  skip?(config: SourceConfig): string | undefined;

  /**
   * The request for a job's full text. Without it, the full text is in the listing response. `config`
   * is the source's configuration (empty when the caller passed none); a credential in it goes into a
   * request header only.
   */
  descriptionRequest?(job: JobSummary, config: SourceConfig): SourceRequest;
  /**
   * A job's full text from the response of `descriptionRequest`, or from the listing response that
   * contains the job when there is no `descriptionRequest`. Undefined when the job is not in it.
   */
  parseDescription?(body: unknown, job: JobSummary): string | undefined;
  /** The company and native id of one of this source's posting URLs. */
  postingFromUrl?(url: URL): PostingRef | undefined;
  /** How to find a company on this board system; boards that support `findCompany` declare it. */
  board?: BoardSupport;
}
