/** Every error code, for reading codes back from stored data such as a snapshot file. */
export const JOB_RADAR_ERROR_CODES = [
  "UNSUPPORTED_URL",
  "POSTING_NOT_FOUND",
  "BOARD_NOT_FOUND",
  "NETWORK",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "RESPONSE_TOO_LARGE",
  "UNEXPECTED_RESPONSE",
  "MODEL_NOT_FOUND",
  "ENDPOINT_NOT_FOUND",
  "REQUEST_REFUSED",
  "NOT_CACHED",
  "INVALID_CONFIG",
  "PLUGIN_ERROR",
  "UNKNOWN_SOURCE",
  "INVALID_OPTION",
  "UNSUPPORTED_CAPABILITY",
  "INVALID_MODEL_OUTPUT",
  "INVALID_PROFILE",
  "INVALID_LABEL",
  "INVALID_HISTORY",
  "INVALID_APPLICATION",
  "INVALID_EXPLANATION",
  "INVALID_ANSWER",
  "INVALID_RESEARCH",
  "INVALID_CV_VERSION",
  "UNSUPPORTED_CHARACTERS",
  "CANCELLED",
  "COST_LIMIT_EXCEEDED",
] as const;

export type JobRadarErrorCode = (typeof JOB_RADAR_ERROR_CODES)[number];

/** The only error type that crosses module boundaries; callers branch on `code`. */
export class JobRadarError extends Error {
  readonly code: JobRadarErrorCode;

  constructor(code: JobRadarErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JobRadarError";
    this.code = code;
  }
}
