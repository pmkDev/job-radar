import { foldText } from "./text.js";

/** The language of a posting's text. `unknown` when the text is too short, mixed or neither. */
export type PostingLanguage = "de" | "en" | "unknown";

/** The level a title names. `unknown` when it names none or several that disagree. */
export type Seniority = "intern" | "junior" | "mid" | "senior" | "lead" | "unknown";

/** A range of whole or half numbers; a single value has `min` equal to `max`. */
export interface NumberRange {
  min: number;
  max: number;
}

/**
 * The working time a text states. `kind` is `flexible` when the text offers both full-time and part-time (or a
 * percentage range that spans 100). `percent` is the share of a full position, `weeklyHours` the hours per week.
 * Nothing readable gives `{ kind: "unknown" }`.
 */
export interface PostingHours {
  kind: "full-time" | "part-time" | "flexible" | "unknown";
  percent?: NumberRange;
  weeklyHours?: NumberRange;
}

/** Common words that a language uses and the other does not (folded: no accents, no umlauts). Words both languages use are left out. */
const GERMAN_WORDS = new Set(
  "und der die das ist nicht mit fur wir sie ein eine einen einem einer zu auf bei von im dem den des oder auch wenn werden wird sind haben uns dich du ihr deine deiner dein aus nach uber durch sich dass bist kannst mehr sowie unser unsere unserem unserer zum zur aber wie vom nur noch viel bieten suchen gute deinen deinem".split(" "),
);
const ENGLISH_WORDS = new Set(
  "the and of to is are you your we our with be have has that this from as at by or not it they their who which what about can all more for on will".split(" "),
);

/** Fewest words a text needs before its language is named; shorter texts say too little. */
const MIN_WORDS = 15;
/** Fewest stop words of the winning language. */
const MIN_STOP_WORDS = 5;
/** The winning language's share of all stop words found; below it the text is mixed. */
const MIN_SHARE = 0.75;

/**
 * The language of a posting's text, German or English, decided by counting common words of each. Reads the text only,
 * never metadata. A short, mixed or other-language text is `unknown`.
 */
export function postingLanguage(text: string): PostingLanguage {
  const words = foldText(text).match(/[a-z]+/g) ?? [];
  if (words.length < MIN_WORDS) return "unknown";
  let german = 0;
  let english = 0;
  for (const word of words) {
    if (GERMAN_WORDS.has(word)) german++;
    if (ENGLISH_WORDS.has(word)) english++;
  }
  const total = german + english;
  if (german >= MIN_STOP_WORDS && german / total >= MIN_SHARE) return "de";
  if (english >= MIN_STOP_WORDS && english / total >= MIN_SHARE) return "en";
  return "unknown";
}

const SENIORITY_PATTERNS: readonly [level: Exclude<Seniority, "unknown">, pattern: RegExp][] = [
  ["intern", /(?<![a-z])(?:intern(?!\s*[)\]]|\s*\/\s*extern)(?<!(?:[(\[]|extern\s*\/\s*)intern)|internship|working student|trainee|azubi|auszubildende[rn]?|werkstudent(?:in)?)(?![a-z])|praktikum|praktikant(?:in)?(?![a-z])/],
  ["junior", /(?<![a-z])(?:junior|jr|entry[ -]level|graduate|berufseinsteiger(?:in)?|absolvent(?:in)?)(?![a-z])/],
  ["mid", /(?<![a-z])(?:mid(?![ -]market)|midlevel|mid[ -]level|intermediate)(?![a-z])/],
  ["senior", /(?<![a-z])(?:senior|sr)(?![a-z])/],
  [
    "lead",
    /(?<![a-z])(?:lead(?! gen)|leader|principal|head of|director|chief)(?![a-z])|(?<![a-z])(?:team|projekt|abteilungs|bereichs|gruppen|standort|filial|schicht|entwicklungs|vertriebs|produktions|betriebs|werks|einkaufs|marketing)?(?:leiter(?:in)?|leitung)(?![a-z])/,
  ],
];

/**
 * The level a job title names, in English or German ("Senior Engineer", "Teamleiter/in", "Praktikant*in"). Gender
 * suffixes do not matter. A title with no level word, or with an entry-level word next to another level, is `unknown`.
 */
export function postingSeniority(title: string): Seniority {
  const folded = foldText(title);
  const found = SENIORITY_PATTERNS.filter(([, pattern]) => pattern.test(folded)).map(([level]) => level);
  const entry = found.some((level) => level === "intern" || level === "junior");
  if (found.includes("lead")) return entry ? "unknown" : "lead";
  const [only, ...others] = found;
  return only !== undefined && others.length === 0 ? only : "unknown";
}

const FULL_TIME = /(?<![a-z])full[ _-]?time|(?<![a-z])vollzeit/;
const PART_TIME = /(?<![a-z])part[ _-]?time|(?<![a-z])teilzeit/;
/** Words that make a percentage a working time ("Pensum 60-80%", "80% Teilzeit") and not another share. */
const WORKLOAD_BEFORE = /(?:pensum|beschaftigungsgrad|arbeitszeit|stellenumfang|workload|working time)(?:\W|betragt|ist|is|von|of){0,16}$/;
/** A working-time word right before a percentage; the percentage then must not be followed by another noun ("Vollzeit 25% Rabatt"). */
const TIME_WORD_BEFORE = /(?:teilzeit|vollzeit|part[ _-]?time|full[ _-]?time)[\s(:]{1,3}$/;
/** What may follow a percentage that sits right after a working-time word: the end of the phrase. */
const PHRASE_END_AFTER = /^[ \t]*(?:$|[\n.,;:)!(|/])/;
const WORKLOAD_AFTER = /^\W{0,3}(?:teilzeit|vollzeit|part[ _-]?time|full[ _-]?time|pensum|stelle|position)/;
/** What a percentage next to a working-time word may mean instead ("Vollzeit, 20% Reisetätigkeit"). */
const OTHER_SHARE_AFTER = /^\W{0,3}(?:reise|travel|home|remote|mobil|bonus|variabl)/;

const NUMBER = "\\d{1,3}(?:[.,]\\d)?";
const DASH = "(?:-|–|—|bis|to|and|und)";
const PERCENT_SIGN = "(?:%|prozent|percent)";
const PERCENT = new RegExp(`(?<![\\d.,])(${NUMBER})(?:\\s*${PERCENT_SIGN})?(?:\\s*${DASH}\\s*(${NUMBER}))?\\s*${PERCENT_SIGN}`, "g");
const WEEKLY_HOURS = new RegExp(
  `(?<![\\d.,])(${NUMBER})(?:\\s*${DASH}\\s*(${NUMBER}))?[\\s-]*(?:h|std\\.?|stunden|hours?|hrs?)[\\s-]*(?:/|pro|per|a|je|in der|der)?[\\s-]*(?:woche|week|wk)(?![a-z])`,
  "g",
);

function toNumber(value: string): number {
  return Number(value.replace(",", "."));
}

function rangeOf(low: string, high: string | undefined): NumberRange | undefined {
  const min = toNumber(low);
  const max = high === undefined ? min : toNumber(high);
  return min <= max ? { min, max } : undefined;
}

/** The percentage range next to a working-time word, or undefined. */
function statedPercent(text: string): NumberRange | undefined {
  for (const match of text.matchAll(PERCENT)) {
    const range = rangeOf(match[1] ?? "", match[2]);
    if (range === undefined || range.min < 10 || range.max > 100) continue;
    const start = match.index ?? 0;
    const before = text.slice(Math.max(0, start - 40), start);
    const after = text.slice(start + match[0].length, start + match[0].length + 20);
    if (OTHER_SHARE_AFTER.test(after)) continue;
    const adjacent = TIME_WORD_BEFORE.test(before) && (PHRASE_END_AFTER.test(after) || WORKLOAD_AFTER.test(after));
    if (adjacent || WORKLOAD_BEFORE.test(before) || WORKLOAD_AFTER.test(after)) return range;
  }
  return undefined;
}

/** Words that tie hours per week to the working time. */
const WORKING_TIME_WORD = /(?<![a-z])(?:full[ _-]?time|part[ _-]?time|vollzeit|teilzeit|pensum|arbeitszeit|wochenarbeitszeit|stellenumfang|workload|working (?:time|hours)|work(?:ing)? week|hours of work|contract|vertrag|beschaftigung|employment)/;
/** What after hours per week makes them a perk or a duty ("10 hours per week of learning time"). */
const PURPOSE_AFTER = /^\W{0,2}(?:of|for|to|on|fur|zum|zur|zu|fuer|paid|bezahlt)(?![a-z])/;

/** The first hours per week that are plausible for a job (5 to 60) and tied to the working time, by a working-time word nearby or by ending the phrase. */
function statedWeeklyHours(text: string): NumberRange | undefined {
  for (const match of text.matchAll(WEEKLY_HOURS)) {
    const range = rangeOf(match[1] ?? "", match[2]);
    if (range === undefined || range.min < 5 || range.max > 60) continue;
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const after = text.slice(end, end + 30);
    if (PURPOSE_AFTER.test(after)) continue;
    const near = WORKING_TIME_WORD.test(text.slice(Math.max(0, start - 40), start)) || WORKING_TIME_WORD.test(after);
    if (near || PHRASE_END_AFTER.test(after)) return range;
  }
  return undefined;
}

function kindOfPercent({ min, max }: NumberRange): PostingHours["kind"] {
  if (max < 100) return "part-time";
  return min >= 100 ? "full-time" : "flexible";
}

/**
 * The working time a text states: full-time or part-time words ("Vollzeit", "part-time"), a percentage ("Pensum
 * 60-80%") and hours per week ("20-30 hours per week", "40-Stunden-Woche"). A percentage decides the kind; otherwise
 * the words do, and a text with both words is `flexible`. Hours alone leave the kind `unknown`. Unreadable text gives
 * `{ kind: "unknown" }`.
 */
export function postingHours(text: string): PostingHours {
  const folded = foldText(text);
  const percent = statedPercent(folded);
  const weeklyHours = statedWeeklyHours(folded);
  const full = FULL_TIME.test(folded);
  const part = PART_TIME.test(folded);
  let kind: PostingHours["kind"] = "unknown";
  if (percent !== undefined) kind = kindOfPercent(percent);
  else if (full && part) kind = "flexible";
  else if (full) kind = "full-time";
  else if (part) kind = "part-time";
  return { kind, ...(percent && { percent }), ...(weeklyHours && { weeklyHours }) };
}
