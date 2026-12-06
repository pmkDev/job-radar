export type JobRadarErrorCode =
  | "UNSUPPORTED_URL"
  | "POSTING_NOT_FOUND"
  | "BOARD_NOT_FOUND"
  | "NETWORK"
  | "RESPONSE_TOO_LARGE"
  | "UNEXPECTED_RESPONSE"
  | "NOT_CACHED"
  | "INVALID_CONFIG"
  | "PLUGIN_ERROR"
  | "UNKNOWN_SOURCE"
  | "INVALID_OPTION";

/** The only error type that crosses module boundaries; callers branch on `code`. */
export class JobRadarError extends Error {
  readonly code: JobRadarErrorCode;

  constructor(code: JobRadarErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JobRadarError";
    this.code = code;
  }
}
