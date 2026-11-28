export type JobRadarErrorCode =
  | "UNSUPPORTED_URL"
  | "BOARD_NOT_FOUND"
  | "NETWORK"
  | "UNEXPECTED_RESPONSE";

/** The only error type that crosses module boundaries; callers branch on `code`. */
export class JobRadarError extends Error {
  readonly code: JobRadarErrorCode;

  constructor(code: JobRadarErrorCode, message: string) {
    super(message);
    this.name = "JobRadarError";
    this.code = code;
  }
}
