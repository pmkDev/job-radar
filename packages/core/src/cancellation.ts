import { JobRadarError } from "./errors.js";

/** Stops a long operation between its steps: throws `CANCELLED` once `signal` has been aborted. */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new JobRadarError("CANCELLED", "The run was cancelled");
}
