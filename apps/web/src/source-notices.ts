/**
 * Sources that carry a notice in the footer, the settings and the setup. The plugin contract has no field for
 * this, so the web app keeps the list itself; the texts are in the messages (`sourceNotices`).
 * - `recruitee`: stops working on 10 February 2027, when Recruitee requires a token of the employer.
 */
export type SourceNoticeId = "recruitee";

const NOTICES: ReadonlySet<string> = new Set<SourceNoticeId>(["recruitee"]);

/** The notice of a source, if it has one. */
export function noticeOf(sourceId: string): SourceNoticeId | undefined {
  return NOTICES.has(sourceId) ? (sourceId as SourceNoticeId) : undefined;
}
