/**
 * Lower case without accents or umlauts ("Zürich" -> "zurich", "Straße" -> "strasse"), so that
 * spellings of the same word compare equal. Digraph spellings ("Zuerich") stay as they are.
 */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/ł/g, "l")
    .replace(/[đð]/g, "d")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
}

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const compiledWords = new WeakMap<readonly string[], RegExp | null>();

/**
 * Whether `text` contains one of `words` as whole words, ignoring case and accents. A word may hold
 * spaces and punctuation ("new york", "st. gallen"). The list is compiled once per array.
 */
export function mentionsAny(text: string, words: readonly string[]): boolean {
  let pattern = compiledWords.get(words);
  if (pattern === undefined) {
    const alternatives = words.map((word) => escapePattern(foldText(word).trim())).filter((word) => word !== "");
    pattern = alternatives.length === 0 ? null : new RegExp(`(?<![a-z0-9])(?:${alternatives.join("|")})(?![a-z0-9])`);
    compiledWords.set(words, pattern);
  }
  return pattern !== null && pattern.test(foldText(text));
}
