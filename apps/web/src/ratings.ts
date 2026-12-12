import type { Label, PostingSnapshot } from "@job-radar/core";
import type { JobRow } from "./radar.js";

/** The posting's fields as the list shows them, with its full text: what a label freezes. */
export function snapshotOf(row: JobRow, text: string): PostingSnapshot {
  return {
    id: row.id,
    sourceId: row.sourceId,
    source: row.source,
    company: row.company,
    title: row.title,
    ...(row.department === undefined ? {} : { department: row.department }),
    ...(row.team === undefined ? {} : { team: row.team }),
    ...(row.employmentType === undefined ? {} : { employmentType: row.employmentType }),
    locations: [...row.locations],
    workModel: row.workModel,
    remote: row.remote,
    ...(row.postedOn === undefined ? {} : { postedOn: row.postedOn }),
    ...(row.compensation === undefined ? {} : { compensation: row.compensation }),
    ...(row.url === undefined ? {} : { url: row.url }),
    text,
  };
}

/** The label of the posting for the variant, if the user rated it. */
export function labelOf(labels: readonly Label[], variantId: string, postingId: string): Label | undefined {
  return labels.find((label) => label.variantId === variantId && label.snapshot.id === postingId);
}

/** The labels with `saved` in place of the label of the same posting and variant, or added. */
export function withLabel(labels: readonly Label[], saved: Label): Label[] {
  return [...labels.filter((label) => label.variantId !== saved.variantId || label.snapshot.id !== saved.snapshot.id), saved];
}

/** The labels without the one of the posting for the variant. */
export function withoutLabel(labels: readonly Label[], variantId: string, postingId: string): Label[] {
  return labels.filter((label) => label.variantId !== variantId || label.snapshot.id !== postingId);
}
