const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;

/** The formatting of one language: numbers, plurals, dates and relative times come from `Intl`, never from hand-made rules. */
export interface Formats {
  /** A whole number with the language's digit grouping. */
  number: (value: number) => string;
  /** An amount of US dollars with the language's currency style; cents at least, and up to four decimals so that a small estimate does not show as zero. */
  usd: (value: number) => string;
  /** A share from 0 to 1 as a percentage with at most one decimal, in the language's style ("12.5%", "12,5 %"). */
  percent: (value: number) => string;
  /** `count` with the noun in the plural form the language picks. A language with more plural categories passes them all in `forms`. */
  counted: (count: number, forms: PluralForms) => string;
  /** How long ago, in the largest unit that fits after rounding: minutes, hours or days. */
  ago: (ms: number) => string;
  /** A `YYYY-MM-DD` day in the language's date style; a text that is no day is returned as it is. */
  day: (value: string) => string;
}

/** The noun by plural category (`Intl.PluralRules`: zero, one, two, few, many, other); `other` is required and used for a category not given. */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

/** The formatters of a BCP 47 language tag such as "en" or "de". */
export function formatsFor(locale: string): Formats {
  const numbers = new Intl.NumberFormat(locale);
  const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const plural = new Intl.PluralRules(locale);
  const percentages = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const dollars = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
  // A posting day has no time zone: it is read and shown in UTC so that it never moves to the day before or after.
  const days = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  return {
    number: (value) => numbers.format(value),
    usd: (value) => dollars.format(value),
    percent: (value) => percentages.format(value),
    counted: (count, forms) => `${numbers.format(count)} ${forms[plural.select(count)] ?? forms.other}`,
    ago: (ms) => {
      const minutes = Math.round(ms / MINUTE_MS);
      if (minutes < 60) return relativeTime.format(-minutes, "minute");
      const hours = Math.round(ms / HOUR_MS);
      if (hours < 24) return relativeTime.format(-hours, "hour");
      return relativeTime.format(-Math.round(ms / DAY_MS), "day");
    },
    day: (value) => {
      const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
      return Number.isNaN(time) ? value : days.format(time);
    },
  };
}
