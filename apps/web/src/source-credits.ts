import type { SourcePlugin } from "@job-radar/core";
import { isWebUrl } from "./radar.js";
import { noticeOf, type SourceNoticeId } from "./source-notices.js";

/**
 * Where the repository records that a source's terms were not (fully) reviewed. The plugin contract has
 * no field for this, so the web app keeps the list itself; every entry repeats a statement of the README:
 * - `not-checked`: Ashby, Greenhouse, Lever, Personio and Workable ("Terms not yet checked"/"its terms were not
 *   checked"), Bundesagentur ("Its terms have not been checked against the Bundesagentur's own conditions").
 * - `not-in-detail`: SmartRecruiters and Recruitee ("have not been checked in detail").
 * A source that is not listed here has no such statement; the app then says nothing about its review.
 */
const TERMS_CHECK: ReadonlyMap<string, TermsCheck> = new Map([
  ["ashby", "not-checked"],
  ["greenhouse", "not-checked"],
  ["lever", "not-checked"],
  ["personio", "not-checked"],
  ["workable", "not-checked"],
  ["ba", "not-checked"],
  ["smartrecruiters", "not-in-detail"],
  ["recruitee", "not-in-detail"],
]);

export type TermsCheck = "not-checked" | "not-in-detail";

/** What the footer shows about one source, taken from the plugin's declaration. */
export interface SourceCredit {
  id: string;
  label: string;
  /** The source's site; undefined unless it is an http or https URL. */
  siteUrl?: string;
  /** The source's terms or API documentation, as the plugin declares it; undefined unless it is an http or https URL. */
  termsUrl?: string;
  /** The text and link the source asks for, where the plugin declares one and its link is an http or https URL. */
  attribution?: { text: string; url: string };
  /** Present where the repository documents that the terms were not (fully) checked. */
  termsCheck?: TermsCheck;
  /** Present where the web app carries a notice for the source (see `source-notices.ts`). */
  notice?: SourceNoticeId;
}

/** One credit per plugin, in plugin order. */
export function sourceCredits(plugins: readonly SourcePlugin[]): SourceCredit[] {
  return plugins.map(({ id, label, site, terms }) => {
    const termsCheck = TERMS_CHECK.get(id);
    const notice = noticeOf(id);
    const { attribution } = terms;
    return {
      id,
      label,
      ...(isWebUrl(site) ? { siteUrl: site } : {}),
      ...(isWebUrl(terms.url) ? { termsUrl: terms.url } : {}),
      ...(attribution && isWebUrl(attribution.url) ? { attribution: { text: attribution.text, url: attribution.url } } : {}),
      ...(termsCheck === undefined ? {} : { termsCheck }),
      ...(notice === undefined ? {} : { notice }),
    };
  });
}
