export const SECTION_KINDS = [
  "must-have",
  "nice-to-have",
  "requirements",
  "responsibilities",
  "benefits",
  "about-company",
  "other",
] as const;

export type SectionKind = (typeof SECTION_KINDS)[number];

/** A heading and the text under it. The heading is empty for text before the first heading. */
export interface PostingSection {
  heading: string;
  /** A guess from the heading alone; advisory. */
  kind: SectionKind;
  text: string;
}

const MAX_HEADING_LENGTH = 60;
const MAX_HEADING_WORDS = 8;

/** Headings that count on their own, in the form `headingKey` produces. */
const KNOWN_HEADINGS: ReadonlySet<string> = new Set([
  "requirements",
  "qualifications",
  "preferred qualifications",
  "what you bring",
  "what you'll bring",
  "who you are",
  "must-haves",
  "must haves",
  "must have",
  "nice-to-haves",
  "nice to haves",
  "nice to have",
  "bonus",
  "bonus points",
  "responsibilities",
  "what you'll do",
  "what you will do",
  "what you'll work on",
  "your impact",
  "about the role",
  "benefits",
  "perks",
  "perks and benefits",
  "what we offer",
  "about us",
  "who we are",
  "why join us",
]);

/** Checked in this order; the first match wins. */
const KIND_RULES: ReadonlyArray<readonly [SectionKind, RegExp]> = [
  ["nice-to-have", /^(?:nice[- ]to[- ]haves?|bonus|preferred|good to have)\b/],
  ["must-have", /^must[- ]haves?\b/],
  ["requirements", /\b(?:requirements|qualifications|what you(?:'ll| will)? bring|who you are)\b/],
  [
    "responsibilities",
    /\b(?:responsibilities|what you(?:'ll| will) (?:do|work on)|how you(?:'ll| will) make an impact|your impact)\b/,
  ],
  ["benefits", /\b(?:benefits|perks|what we offer)\b/],
  ["about-company", /\b(?:about us|who we are|why join us)\b/],
];

/** Lower-cased heading without emoji, curly quotes and trailing punctuation. */
function headingKey(line: string): string {
  return line
    .replace(/[\p{Extended_Pictographic}️‍]/gu, "")
    .replace(/[’‘]/g, "'")
    .replace(/[\s:?!.\-–—]+$/u, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isHeading(line: string): boolean {
  if (line.length === 0 || line.length > MAX_HEADING_LENGTH) return false;
  const key = headingKey(line);
  if (key === "") return false;
  if (KNOWN_HEADINGS.has(key)) return true;
  if (line.split(/\s+/).length > MAX_HEADING_WORDS) return false;
  const shoutsInCapitals =
    (line.match(/\p{L}/gu) ?? []).length >= 4 && line === line.toUpperCase() && line !== line.toLowerCase();
  return shoutsInCapitals || line.endsWith(":");
}

function kindOf(heading: string): SectionKind {
  const key = headingKey(heading);
  return KIND_RULES.find(([, pattern]) => pattern.test(key))?.[0] ?? "other";
}

/**
 * Cuts a posting description into flat sections at its headings. A line is a heading when it is
 * short and either a known heading, written in capitals, or ends with a colon. Sentence-like lines
 * are never headings: wrongly splitting is worse than not splitting. A heading with no text of its
 * own produces no section.
 */
export function splitSections(descriptionText: string): PostingSection[] {
  const sections: PostingSection[] = [];
  let heading = "";
  let lines: string[] = [];

  const close = (): void => {
    const text = lines.join("\n").trim();
    if (text !== "") sections.push({ heading, kind: kindOf(heading), text });
    lines = [];
  };

  for (const rawLine of descriptionText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (isHeading(line)) {
      close();
      heading = line;
    } else {
      lines.push(rawLine);
    }
  }
  close();
  return sections;
}
