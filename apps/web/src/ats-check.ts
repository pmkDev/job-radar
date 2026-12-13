import { atsKeywordCoverage, checkAtsLayout, type AtsKeywordCoverage, type AtsLayoutReport, type FitExplanation, type StructuredCv } from "@job-radar/core";
import { renderCvPdf } from "./cv-pdf.js";

/** What the ATS check found for one CV: the layout rules on the text read back from its PDF, and the coverage of the posting's must-have terms. */
export interface AtsCheckResult {
  layout: AtsLayoutReport;
  coverage: AtsKeywordCoverage;
  /** Whether the posting has an explanation; coverage without one is unavailable because there is nothing to take terms from. */
  explained: boolean;
}

/** The text of every page of a PDF, in reading order, read on this device. The library loads on the first call, as its own chunk. */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(bytes.slice()), { mergePages: false });
  return text.join("\n");
}

/**
 * The must-have terms of an explanation of a posting: the requirements it found met and the ones it found missing.
 * Without an explanation there are none (`undefined`), and coverage is not available.
 */
export function mustHaveTermsOf(explanation: FitExplanation | undefined): string[] | undefined {
  return explanation ? [...explanation.mustHavesMet.map(({ requirement }) => requirement), ...explanation.mustHavesMissing] : undefined;
}

/**
 * Makes the PDF of the CV (the one the export gives), reads its text back and runs the ATS layout rules on both, and
 * the coverage of the must-have terms when there are some. Works on this device only; no request is made. Rejects with
 * the reason when the PDF cannot be made (a character its font lacks) or read.
 */
export async function runAtsCheck(cv: StructuredCv, mustHaveTerms: readonly string[] | undefined): Promise<AtsCheckResult> {
  const extracted = await pdfText(await renderCvPdf(cv));
  return {
    layout: checkAtsLayout(cv, extracted),
    coverage: atsKeywordCoverage(cv, mustHaveTerms ?? []),
    explained: mustHaveTerms !== undefined,
  };
}
