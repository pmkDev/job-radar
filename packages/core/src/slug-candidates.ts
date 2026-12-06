/** Company forms and filler words that are no part of a board slug. */
const LEGAL_FORMS = new Set([
  "gmbh", "ag", "se", "kg", "ug", "ohg", "gbr", "mbh", "ev", "kgaa",
  "inc", "llc", "ltd", "corp", "corporation", "plc", "bv", "nv", "sa", "sas", "srl", "oy", "ab", "as", "limited",
]);

/** Letters, digits, dots, underscores and hyphens, starting with a letter or digit: what a slug looks like. */
const SLUG_LIKE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Most spellings tried per board system, so that one query never sends more requests than this per system. */
const MAX_SPELLINGS = 3;

function plainText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/**
 * The slugs a query may stand for, most likely first. A slug-like query is taken as it is (and in
 * lower case); a company name is reduced to its words without legal forms, joined by hyphens and
 * run together.
 */
export function slugSpellings(query: string): { lower: string[]; typed: string | undefined } {
  const text = query.trim();
  if (SLUG_LIKE.test(text)) {
    const lower = text.toLowerCase();
    return { lower: [lower], typed: text === lower ? undefined : text };
  }
  const words = plainText(text).split(/[^a-z0-9]+/).filter(Boolean);
  const names = words.filter((word) => !LEGAL_FORMS.has(word));
  const kept = names.length > 0 ? names : words;
  const spellings = [kept.join("-"), kept.join("")].filter(Boolean);
  return { lower: [...new Set(spellings)].slice(0, MAX_SPELLINGS), typed: undefined };
}
