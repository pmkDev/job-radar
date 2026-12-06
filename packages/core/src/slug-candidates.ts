/** Legal forms that end a company name and are no part of a board slug. */
const LEGAL_FORMS = new Set([
  "gmbh", "ag", "se", "kg", "ug", "ohg", "gbr", "mbh", "ev", "kgaa",
  "inc", "llc", "ltd", "corp", "corporation", "plc", "bv", "nv", "sa", "sas", "srl", "oy", "ab", "as", "limited",
]);

/** Letters, digits, dots, underscores and hyphens, starting with a letter or digit: what a slug looks like. */
const SLUG_LIKE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Most spellings tried per board system, so that one query never sends more requests than this per system. */
const MAX_SPELLINGS = 3;

function plainText(text: string, keepCase = false): string {
  const folded = text.normalize("NFC");
  return (keepCase ? folded : folded.toLowerCase())
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/**
 * The slugs a query may stand for, most likely first. A slug-like query is taken as it is (and in
 * lower case); a company name is reduced to its words without legal forms, joined by hyphens and
 * run together, the latter also as typed when it has capitals.
 */
export function slugSpellings(query: string): { lower: string[]; typed: string | undefined } {
  const text = query.trim();
  if (SLUG_LIKE.test(text)) {
    const lower = text.toLowerCase();
    return { lower: [lower], typed: text === lower ? undefined : text };
  }
  const words = plainText(text, true).split(/[^A-Za-z0-9]+/).filter(Boolean);
  const kept = [...words];
  while (kept.length > 1 && LEGAL_FORMS.has((kept[kept.length - 1] ?? "").toLowerCase())) kept.pop();
  const lowerKept = kept.map((word) => word.toLowerCase());
  const spellings = [lowerKept.join("-"), lowerKept.join("")].filter(Boolean);
  const lower = [...new Set(spellings)].slice(0, MAX_SPELLINGS);
  // Words typed with capitals, run together ("Bosch Group" -> "BoschGroup"), for systems where case matters.
  const joined = kept.join("");
  return { lower, typed: !joined || lower.includes(joined) ? undefined : joined };
}
