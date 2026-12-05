export { JobRadarError, type JobRadarErrorCode } from "./errors.js";
export { jobId, jobSummary, type JobFields } from "./job.js";
export type {
  CompanyRef,
  CredentialSpec,
  ParseContext,
  PostingRef,
  SourceConfig,
  SourcePlugin,
  SourceRequest,
  SourceTerms,
} from "./plugin.js";
export { WORK_MODELS, type JobPosting, type JobSummary, type WorkModel } from "./posting.js";
export { resolveWith, type ResolveOptions } from "./resolve.js";
export {
  DEFAULT_MAX_PAGES,
  runSources,
  type RunConfig,
  type RunOptions,
  type RunResult,
  type SourceError,
  type SourceState,
  type SourceStatus,
} from "./runner.js";
export { SECTION_KINDS, splitSections, type PostingSection, type SectionKind } from "./sections.js";
export {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchTransport,
  type FetchTransportOptions,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "./transport.js";
