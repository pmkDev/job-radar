import { CV_HEADINGS, type StructuredCv } from "./generate-cv.js";
import { SKILL_SYNONYMS, type SkillSynonymGroup } from "./skill-synonyms.js";
import { foldText, mentionsAny } from "./text.js";

/** The layout rules of an ATS-friendly CV that `checkAtsLayout` reports on. */
export type AtsRule = "single-column" | "standard-headings" | "extractable-text" | "reading-order";

/** One rule's verdict; the reason says why, and never repeats text of the CV beyond a standard or offending heading. */
export interface AtsRuleResult {
  rule: AtsRule;
  passed: boolean;
  reason: string;
}

export interface AtsLayoutReport {
  /** True when every rule passed. */
  passed: boolean;
  rules: AtsRuleResult[];
}

/** The share of the posting's must-have terms found in a CV; not available without terms, never 100 % by default. */
export type AtsKeywordCoverage =
  | { available: false; reason: string }
  | {
      available: true;
      /** Found terms as a percentage of all terms, rounded to one decimal. */
      percent: number;
      found: string[];
      missing: string[];
    };

/** A column gap in a line: a tab or three spaces in a row, which text extraction of a multi-column page leaves between columns. */
const COLUMN_GAP = /\t| {3,}/;
/** Less than this share of letters and digits among the non-space characters means the text is garbled. */
const MIN_WORD_CHAR_SHARE = 0.7;
const MIN_EXTRACTED_CHARS = 20;

function shown(cv: StructuredCv) {
  return cv.sections.filter(({ lines }) => lines.length > 0);
}

/** Lower case, accent-free, soft hyphens removed and runs of white space as one space, so that wrapping does not matter. */
function normalised(text: string): string {
  return foldText(text.replace(/­/g, "")).replace(/\s+/g, " ").trim();
}

function singleColumn(cv: StructuredCv, extracted: string): AtsRuleResult {
  const rule = "single-column";
  const cvGap = shown(cv).some(({ lines }) => lines.some(({ text }) => COLUMN_GAP.test(text)));
  if (cvGap) return { rule, passed: false, reason: "A line of the CV holds a tab or a wide gap, which reads as columns" };
  const index = extracted.split(/\r?\n/).findIndex((line) => COLUMN_GAP.test(line.trim()));
  if (index >= 0) return { rule, passed: false, reason: `Line ${index + 1} of the extracted text has a wide gap between its words, which suggests columns or a table` };
  return { rule, passed: true, reason: "Every section is a single run of lines with no tab or column gap" };
}

function standardHeadings(cv: StructuredCv): AtsRuleResult {
  const rule = "standard-headings";
  const standard = CV_HEADINGS[cv.language];
  const bad = shown(cv).filter(({ kind }) => normalised(cv.headings[kind] ?? "") !== normalised(standard[kind]));
  if (bad.length === 0) return { rule, passed: true, reason: "Every heading is the standard one of the CV's language" };
  const list = bad.map(({ kind }) => `"${cv.headings[kind] ?? ""}" (expected "${standard[kind]}")`).join(", ");
  return { rule, passed: false, reason: `Non-standard heading: ${list}` };
}

function extractableText(extracted: string): AtsRuleResult {
  const rule = "extractable-text";
  const text = extracted.trim();
  if (text === "") return { rule, passed: false, reason: "No text could be extracted" };
  if (text.length < MIN_EXTRACTED_CHARS) return { rule, passed: false, reason: "Too little text could be extracted" };
  if (/[�\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return { rule, passed: false, reason: "The extracted text holds replacement or control characters, so it is garbled" };
  const visible = [...text.replace(/\s/g, "")];
  const wordChars = visible.filter((char) => /[\p{L}\p{N}]/u.test(char)).length;
  if (wordChars / visible.length < MIN_WORD_CHAR_SHARE) return { rule, passed: false, reason: "Most of the extracted text is not letters or digits, so it is garbled" };
  return { rule, passed: true, reason: "Text was extracted and reads as words" };
}

function readingOrder(cv: StructuredCv, extracted: string): AtsRuleResult {
  const rule = "reading-order";
  const text = normalised(extracted);
  if (text === "") return { rule, passed: false, reason: "There is no extracted text to compare with the CV" };
  let cursor = 0;
  for (const section of shown(cv)) {
    const heading = normalised(cv.headings[section.kind] ?? "");
    const at = heading === "" ? -1 : text.indexOf(heading, cursor);
    if (at < 0) return { rule, passed: false, reason: `The "${cv.headings[section.kind]}" heading is missing from the extracted text or comes out of order` };
    cursor = at + heading.length;
    for (const [index, line] of section.lines.entries()) {
      const wanted = normalised(line.text);
      if (wanted === "") continue;
      const found = text.indexOf(wanted, cursor);
      if (found < 0) return { rule, passed: false, reason: `Line ${index + 1} of the "${cv.headings[section.kind]}" section is missing from the extracted text or comes out of order` };
      cursor = found + wanted.length;
    }
  }
  return { rule, passed: true, reason: "Every heading and line appears in the extracted text, in the CV's order" };
}

/**
 * Checks a structured CV and the text extracted back from its rendered file against the ATS layout rules, each reported
 * as pass or fail with a reason: one column (no tab or column gap in the CV or the extracted text), standard headings
 * only (the CV language's `CV_HEADINGS`), extracted text present and not garbled, and every heading and line found in
 * the extracted text in the CV's order (white space, case, accents and soft hyphens ignored). Pure: no file, provider or
 * clock; the caller extracts the text.
 */
export function checkAtsLayout(cv: StructuredCv, extractedText: string): AtsLayoutReport {
  const rules = [singleColumn(cv, extractedText), standardHeadings(cv), extractableText(extractedText), readingOrder(cv, extractedText)];
  return { passed: rules.every(({ passed }) => passed), rules };
}

/**
 * The share, in percent, of the posting's must-have terms that the CV's lines name, as whole words ignoring case and
 * accents; a term also counts when the CV names a skill the synonym list holds as a synonym of a listed skill the term
 * names. Terms are taken from the explanation of the posting (its met and missing must-haves). Repeated terms count
 * once. No terms gives `available: false`, not 100 %.
 */
export function atsKeywordCoverage(cv: StructuredCv, mustHaveTerms: readonly string[], groups: readonly SkillSynonymGroup[] = SKILL_SYNONYMS): AtsKeywordCoverage {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of mustHaveTerms) {
    const term = raw.trim().replace(/\s+/g, " ");
    const key = foldText(term);
    if (term === "" || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  if (terms.length === 0) return { available: false, reason: "The posting has no must-have terms to compare" };
  const cvText = cv.sections.flatMap(({ lines }) => lines.map(({ text }) => text)).join("\n");
  const found: string[] = [];
  const missing: string[] = [];
  for (const term of terms) {
    const alternatives = [term, ...groups.filter(({ terms: group }) => mentionsAny(term, group)).flatMap(({ terms: group }) => group)];
    (mentionsAny(cvText, alternatives) ? found : missing).push(term);
  }
  return { available: true, percent: Math.round((found.length / terms.length) * 1000) / 10, found, missing };
}
