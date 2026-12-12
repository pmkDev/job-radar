import type { JobSummary } from "./posting.js";

/**
 * How many of a source's postings lack a fact, as shares between 0 and 1. `text` is `not-measured` when the
 * source loads its text only on demand, so that the text is not counted as missing for every posting.
 */
export interface DataQuality {
  /** The postings the shares are over; at least 1. */
  postings: number;
  /** Share of postings that name no location. */
  withoutLocation: number;
  /** Share of postings with no posting date. */
  withoutDate: number;
  /** Share of postings with no text, or `not-measured`. */
  withoutText: number | "not-measured";
}

/**
 * The data quality shares over one source's postings. `hasText` tells whether a posting has text; without it the
 * text share is `not-measured`. No postings give `undefined` instead of shares.
 */
export function dataQuality(postings: readonly JobSummary[], hasText?: (job: JobSummary) => boolean): DataQuality | undefined {
  const total = postings.length;
  if (total === 0) return undefined;
  const share = (missing: (job: JobSummary) => boolean) => postings.filter(missing).length / total;
  return {
    postings: total,
    withoutLocation: share((job) => job.locations.length === 0),
    withoutDate: share((job) => job.postedOn === undefined),
    withoutText: hasText ? share((job) => !hasText(job)) : "not-measured",
  };
}
