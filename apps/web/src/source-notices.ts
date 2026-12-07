/**
 * Sources that carry a notice in the footer, the settings and the setup. The plugin contract has no field for
 * this, so the web app keeps the list itself; the texts are in the messages (`sourceNotices`).
 * - `recruitee`: stops working on 10 February 2027, when Recruitee requires a token of the employer.
 * - `adzuna`: the free tier is meant for evaluation, and every user brings their own key.
 */
export type SourceNoticeId = "recruitee" | "adzuna";

const NOTICES: ReadonlySet<string> = new Set<SourceNoticeId>(["recruitee", "adzuna"]);

/** The notice of a source, if it has one. */
export function noticeOf(sourceId: string): SourceNoticeId | undefined {
  return NOTICES.has(sourceId) ? (sourceId as SourceNoticeId) : undefined;
}

/** Whether the notice also explains why the source fails with HTTP 401 (it does for the source that ends, not for a source with a key). */
export function explainsRefusal(notice: SourceNoticeId): boolean {
  return notice === "recruitee";
}
