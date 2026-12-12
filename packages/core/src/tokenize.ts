import { postingLanguage } from "./posting-facts.js";
import { foldText } from "./text.js";

/**
 * Tokenisation for the lexical matching stage, for German and English postings.
 *
 * Decisions, each covered by behaviour tests:
 * - Case and accents are folded like everywhere else in the core (`foldText`): "Zürich" and "Zurich", "Straße" and
 *   "strasse" are the same token, and so are "für" and "fur". Digraph spellings ("Zuerich") are not merged.
 * - German compounds are left as they are ("Datenbankadministrator" is one token); nothing is split into parts.
 * - Gendered forms are reduced to their stem: "Entwickler*in", "Entwickler:innen", "Entwickler/in", "EntwicklerInnen" and
 *   "Entwickler" are the same token, and the markers "(m/w/d)", "(w/m/x)" and "m/w/d" are dropped.
 * - Tokens are runs of letters and digits; "c++" and "c#" keep their sign, so they stay different from the word "c".
 *   Other single characters are dropped.
 * - Stop words are dropped, the common function words of both languages (a short list, not a linguistic one).
 * - Stemming is light and depends on the language of the text. English strips the plural "s", "ies" and "ing";
 *   German strips one inflection ending ("e", "en", "er", "es", ...). A stem keeps at least 4 characters, so short
 *   words and names stay whole. No other normalisation is made: "managed" and "manage" stay different.
 * - The language is the text's own, decided by `postingLanguage`; a text it cannot place is treated as English.
 * - A query is the exception (`tokenizeQuery`): German postings are full of English tool names ("Kubernetes",
 *   "Services"), so each query word is stemmed both ways and matches a document in either language.
 */

export type TokenLanguage = "de" | "en";

/** Function words dropped from both languages, folded (no accents, no umlauts). */
const STOP_WORDS: Record<TokenLanguage, ReadonlySet<string>> = {
  en: new Set(
    "a an the and or of to in on at by for with from as is are was were be been being it its this that these those you your we our us they their who which what will can may not no all any more about into over also".split(" "),
  ),
  de: new Set(
    "der die das den dem des ein eine einen einem einer eines und oder aber auch nicht kein keine mit fur von zu zum zur im in am an auf bei aus nach uber durch um als wie wir uns unser unsere unserem unserer sie ihr ihre du dich dir dein deine deinen deinem ist sind war waren wird werden hat haben dass wenn sich es nur noch sehr mehr sowie bis gegen".split(" "),
  ),
};

/** Whole-word markers of the gender notation; "(m/w/d)" and "m/w/d" alike. */
const GENDER_MARKER = /\(?\s*(?<![\p{L}\p{N}])[mwdfx]\s*[/|]\s*[mwdfx](?:\s*[/|]\s*[mwdfx])?(?![\p{L}\p{N}])\s*\*?\s*\)?/giu;
/** "Entwickler*in", "Entwickler:innen", "Entwickler_in", "Entwickler/-in": the stem stays. */
const GENDER_SUFFIX = /(?<=\p{L})[*:_/]-?in(?:nen)?(?![\p{L}\p{N}])/giu;
/** "EntwicklerInnen" and "EntwicklerIn" (capital I inside a word): the stem stays. "LinkedIn" is a name, not a form. */
const GENDER_INNER_I = /(?<=\p{Ll})(?<!Linked)In(?:nen)?(?![\p{L}\p{N}])/gu;

const TOKEN = /[\p{L}\p{N}]+(?:[+#]+)?/gu;

const MIN_STEM = 4;

const GERMAN_ENDINGS = ["ern", "en", "er", "em", "es", "e"] as const;

function stemEnglish(word: string): string {
  if (/[+#]$/.test(word)) return word;
  if (word.endsWith("ies") && word.length - 3 >= MIN_STEM - 1) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ing") && word.length - 3 >= MIN_STEM) {
    const stem = word.slice(0, -3);
    // "running" -> "run", not "runn"; "engineering" -> "engineer".
    return /([^aeiou])\1$/.test(stem) && !/(ss|ll|ff)$/.test(stem) ? stem.slice(0, -1) : stem;
  }
  if (word.endsWith("s") && !/(ss|us|is)$/.test(word) && word.length - 1 >= MIN_STEM) return word.slice(0, -1);
  return word;
}

function stemGerman(word: string): string {
  if (/[+#]$/.test(word) || /\d/.test(word)) return word;
  for (const ending of GERMAN_ENDINGS) {
    if (word.endsWith(ending) && word.length - ending.length >= MIN_STEM) return word.slice(0, -ending.length);
  }
  return word;
}

function prepare(text: string): string[] {
  // Gender notation is read before folding, because it depends on capitals ("EntwicklerInnen").
  const plain = text.replace(GENDER_MARKER, " ").replace(GENDER_SUFFIX, "").replace(GENDER_INNER_I, "");
  return foldText(plain).match(TOKEN) ?? [];
}

const isDropped = (raw: string, stop: ReadonlySet<string>): boolean => stop.has(raw) || (raw.length < 2 && !/[+#]/.test(raw));

/** The tokens of a text: folded, without gender markers and stop words, stemmed. `language` defaults to the text's own. */
export function tokenize(text: string, language?: TokenLanguage): string[] {
  const lang: TokenLanguage = language ?? (postingLanguage(text) === "de" ? "de" : "en");
  const stem = lang === "de" ? stemGerman : stemEnglish;
  return prepare(text)
    .filter((raw) => !isDropped(raw, STOP_WORDS[lang]))
    .map(stem);
}

/**
 * The tokens of a query text: like `tokenize`, but every word gives its English and its German stem (one token when
 * both are the same), and a word counts as a stop word when either language lists it. Repeats are kept, so that a
 * repeated word weighs more.
 */
export function tokenizeQuery(text: string): string[] {
  const stop = new Set([...STOP_WORDS.en, ...STOP_WORDS.de]);
  return prepare(text)
    .filter((raw) => !isDropped(raw, stop))
    .flatMap((raw) => [...new Set([stemEnglish(raw), stemGerman(raw)])]);
}
