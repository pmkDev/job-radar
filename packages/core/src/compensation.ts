import { foldText } from "./text.js";

/** The currencies a compensation text can name, by their ISO code. */
export type CompensationCurrency = "EUR" | "USD" | "GBP" | "CHF" | "CAD" | "AUD";

/** The period an amount is stated for. */
export type CompensationPeriod = "year" | "month" | "hour";

/**
 * The range a compensation text states, in the currency and period the text states. `min` and `max` are equal for a
 * single value; "from 40,000" has only `min`, "up to 70,000" only `max`. `currency` and `period` are left out when
 * the text does not say them ("60k" names neither). The amounts are never converted between periods or currencies.
 */
export interface KnownCompensation {
  kind: "known";
  min?: number;
  max?: number;
  currency?: CompensationCurrency;
  period?: CompensationPeriod;
}

/** What a compensation text states: a range, or `unknown` when it is text only, ambiguous or conflicting. */
export type ParsedCompensation = KnownCompensation | { kind: "unknown" };

const UNKNOWN: ParsedCompensation = { kind: "unknown" };

/** Currency words, codes and signs. A dollar sign is US dollars unless a prefix names another country ("CA$"). */
const CURRENCY = "(?:€|£|(?:(?<![a-z])(?:us|ca|c|au|a))?\\$|(?<![a-z])(?:eur|euros?|usd|gbp|chf|cad|aud|dollars?|pounds?)(?![a-z]))";
const CURRENCY_PATTERN = new RegExp(CURRENCY, "g");

/** Currency by folded token. Words and codes share a table with the signs. */
function currencyOf(token: string): CompensationCurrency {
  switch (token) {
    case "€":
    case "eur":
    case "euro":
    case "euros":
      return "EUR";
    case "£":
    case "gbp":
    case "pound":
    case "pounds":
      return "GBP";
    case "chf":
      return "CHF";
    case "cad":
    case "ca$":
    case "c$":
      return "CAD";
    case "aud":
    case "au$":
    case "a$":
      return "AUD";
    default:
      return "USD";
  }
}

/** A whole number with grouping, or a plain number with an optional decimal part; the grouping may be `.`, `,`, `'` or a space. */
const NUMBER = "\\d{1,3}(?:[.,'\\u2019\\u02bc\\u00a0\\u202f ]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d+)?";
const AMOUNT = `(?<![\\d.,])(?:${NUMBER})(?![.,]?\\d)(?:k(?![a-z0-9]))?`;
const SEPARATOR = "\\s*((?:[-–—‐‑−]|(?<![a-z])(?:to|bis|and|und|till|until)(?![a-z])))\\s*";
/** One amount with the currency sign or code next to it; a percentage is no amount. */
const SIDE = `(?:(${CURRENCY})\\s*)?(${AMOUNT})(?!\\s*(?:%|percent|prozent))(?:\\s*(${CURRENCY}))?`;
const EXPRESSION = new RegExp(`${SIDE}(?:${SEPARATOR}${SIDE})?`, "g");

/** Words before a single amount that make it a lower or an upper bound. */
const LOWER_BOUND = /(?<![a-z])(?:from|ab|ab einem|starting (?:at|from)|min(?:imum)?|mindestens|at least|over|uber)\W{0,3}$/;
const UPPER_BOUND = /(?<![a-z])(?:up to|upto|bis zu|bis|max(?:imum)?|maximal|at most|hochstens)\W{0,3}$/;

const PER = "(?:per|a|an|pro|je|im|each)\\s+";
const PERIODS: readonly [period: CompensationPeriod, pattern: RegExp][] = [
  ["year", new RegExp(`(?<![a-z])${PER}(?:year|yr|jahr|annum)(?![a-z])|\\/\\s*(?:year|yr|jahr)(?![a-z])|(?<![a-z])(?:yearly|annually|jahrlich|jahresgehalt|jahresbrutto|jahresgrundgehalt|jahresverdienst|annual (?:salary|pay|compensation|base))(?![a-z])|(?<![a-z])p\\.\\s?a\\.?`)],
  ["month", new RegExp(`(?<![a-z])${PER}(?:month|mo|monat)(?![a-z])|\\/\\s*(?:month|mo|mth|monat)(?![a-z])|(?<![a-z])(?:monthly|monatlich|mtl|monatsgehalt|monatsbrutto)(?![a-z])`)],
  ["hour", new RegExp(`(?<![a-z])${PER}(?:hour|hr|stunde|std)(?![a-z])|\\/\\s*(?:hour|hr|h|stunde|std)(?![a-z])|(?<![a-z])(?:hourly|stundlich|stundenlohn|stundensatz)(?![a-z])`)],
];
/** Periods the function does not name; a text that states only these is `unknown`. */
const OTHER_PERIOD = new RegExp(`(?<![a-z])${PER}(?:week|wk|woche|day|tag)(?![a-z])|\\/\\s*(?:week|wk|woche|day|tag)(?![a-z])|(?<![a-z])(?:weekly|daily|wochentlich|taglich|wochenlohn|tagessatz|day rate)(?![a-z])`);

/** Weekly working hours ("40 hours/week", "40-Stunden-Woche"); they are no pay and name no pay period. */
const WEEKLY_HOURS = /(?<![\d.,])\d{1,3}(?:[.,]\d)?(?:\s*(?:-|–|to|bis)\s*\d{1,3}(?:[.,]\d)?)?[\s-]*(?:h|std\.?|stunden|hours?|hrs?)[\s-]*(?:\/|pro|per|a|je|in der)?[\s-]*(?:woche|week|wk)(?![a-z])/g;

/** The value of an amount in the notations of both languages: "70,000", "70.000", "45.5", "60,75", "1.234,50", "70'000", "70 000". */
function valueOf(raw: string, thousands: boolean): number {
  const compact = raw.replace(/['\u2019\u02bc\u00a0\u202f ]/g, "");
  const dot = compact.lastIndexOf(".");
  const comma = compact.lastIndexOf(",");
  let decimalAt = Math.max(dot, comma);
  if (decimalAt >= 0 && (dot < 0 || comma < 0)) {
    const mark = compact[decimalAt] ?? "";
    const repeated = compact.split(mark).length > 2;
    const afterMark = compact.length - decimalAt - 1;
    // One mark followed by three digits groups thousands ("70,000"), unless a "k" says the number is short ("1.500k").
    if (repeated || (afterMark === 3 && thousands && decimalAt <= 3)) decimalAt = -1;
  }
  const whole = decimalAt < 0 ? compact.replace(/[.,]/g, "") : `${compact.slice(0, decimalAt).replace(/[.,]/g, "")}.${compact.slice(decimalAt + 1)}`;
  return Number(whole);
}

interface Side {
  value: number;
  suffix: boolean;
}

function sideOf(amount: string): Side | undefined {
  const suffix = amount.endsWith("k");
  const value = valueOf(suffix ? amount.slice(0, -1) : amount, !suffix);
  return Number.isFinite(value) && value > 0 ? { value, suffix } : undefined;
}

const roundCents = (value: number): number => Math.round(value * 100) / 100;

interface Found {
  min: number | undefined;
  max: number | undefined;
  /** Whether a currency sign, code or "k" sits next to the amounts. */
  marked: boolean;
}

/** The range in one match of `EXPRESSION`, or undefined when its amounts do not make a range. */
function foundIn(match: RegExpMatchArray, before: string): Found | undefined {
  const [, firstBefore, firstAmount, firstAfter, separator, secondBefore, secondAmount, secondAfter] = match;
  const first = sideOf(firstAmount ?? "");
  if (first === undefined) return undefined;
  const marked = Boolean(firstBefore ?? firstAfter ?? secondBefore ?? secondAfter) || first.suffix;
  const second = secondAmount === undefined ? undefined : sideOf(secondAmount);
  if (secondAmount !== undefined && second === undefined) return undefined;
  const single = (): Found => {
    const value = first.suffix ? roundCents(first.value * 1000) : first.value;
    if (LOWER_BOUND.test(before)) return { min: value, max: undefined, marked };
    if (UPPER_BOUND.test(before)) return { min: undefined, max: value, marked };
    return { min: value, max: value, marked };
  };
  if (second === undefined) return single();
  // "50-70k" means 50k-70k: the "k" of the second amount also counts for a small first one.
  const low = first.suffix || (second.suffix && first.value < 1000) ? first.value * 1000 : first.value;
  const high = second.suffix ? second.value * 1000 : second.value;
  const range = { min: roundCents(low), max: roundCents(high), marked: marked || second.suffix };
  // "EUR 60 - 70,000" or "30 days and EUR 60,000" joins unrelated numbers, not the ends of one range.
  if (range.min <= range.max && range.max <= range.min * 10) return range;
  if (range.min <= range.max) return /[a-z]/.test(separator ?? "") && !(secondBefore ?? secondAfter) ? single() : undefined;
  // "EUR 60,000 and 30 days of leave": a word before a smaller number does not make a range; a reversed "90,000 - 60,000" is no salary.
  return /[a-z]/.test(separator ?? "") ? single() : undefined;
}

/** The one currency the text names, `undefined` for none, or "conflict" for several. */
function currencyIn(text: string): CompensationCurrency | undefined | "conflict" {
  const found = new Set([...text.matchAll(CURRENCY_PATTERN)].map((match) => currencyOf(match[0].replace(/\s/g, ""))));
  if (found.size > 1) return "conflict";
  return [...found][0];
}

/** The one period the text names, `undefined` for none, or "conflict" for several or for one that is not supported. */
function periodIn(text: string): CompensationPeriod | undefined | "conflict" {
  const found = PERIODS.filter(([, pattern]) => pattern.test(text)).map(([period]) => period);
  if (found.length > 1) return "conflict";
  if (found.length === 0 && OTHER_PERIOD.test(text)) return "conflict";
  return found[0];
}

/**
 * The range, currency and period a compensation text states, in English or German notation: "EUR 70,000 - 90,000",
 * "€50k - €70k", "60.000 € pro Jahr", "45.5 USD per hour", "up to 70000 EUR yearly". Amounts and periods stay as the
 * text states them; nothing is converted. Text only ("competitive"), a bare number, several different amounts,
 * several currencies or periods, or a period this function does not name (week, day) give `{ kind: "unknown" }`.
 */
export function parseCompensation(text: string): ParsedCompensation {
  const folded = foldText(text).replace(WEEKLY_HOURS, " ");
  const currency = currencyIn(folded);
  const period = periodIn(folded);
  if (currency === "conflict" || period === "conflict") return UNKNOWN;
  const all = [...folded.matchAll(EXPRESSION)].flatMap((match) => {
    const found = foundIn(match, folded.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0));
    return found === undefined ? [] : [found];
  });
  // Amounts with a sign, code or "k" are the pay; plain numbers count only when a period says they are pay.
  const marked = all.filter((found) => found.marked);
  const candidates = marked.length > 0 ? marked : period === undefined ? [] : all;
  const [only, ...others] = candidates;
  if (only === undefined || others.some((other) => other.min !== only.min || other.max !== only.max)) return UNKNOWN;
  return {
    kind: "known",
    ...(only.min !== undefined && { min: only.min }),
    ...(only.max !== undefined && { max: only.max }),
    ...(currency && { currency }),
    ...(period && { period }),
  };
}
