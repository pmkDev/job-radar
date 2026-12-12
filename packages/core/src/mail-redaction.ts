/**
 * Local redaction of a pasted mail: email addresses, phone numbers (German and international formats), the signature
 * and, as far as it can tell, postal addresses are replaced by short markers before the text is shown or goes anywhere
 * else. It is a pure function of the text, runs on the device and imports nothing from Node.
 *
 * The rules are heuristics and best effort: a name in the body, an unusual number format or a signature without a
 * sign-off can stay behind, so the text is always shown to the user to check. Dates, years, times and reference numbers
 * are not touched.
 */

/** What was taken out, to tell the user; a count of 0 means that nothing of that kind was found. */
export interface MailRedaction {
  /** The mail after redaction, with Unix line breaks and without leading or trailing blank lines. */
  text: string;
  removed: {
    emailAddresses: number;
    phoneNumbers: number;
    postalAddresses: number;
    /** Whether a signature block (after a delimiter or a sign-off) or a footer such as "Sent from my iPhone" was cut. */
    signature: boolean;
  };
}

const EMAIL_MARK = "[email]";
const PHONE_MARK = "[phone]";
const ADDRESS_MARK = "[address]";
const SIGNATURE_MARK = "[signature removed]";

/** Private-use characters stand in for dates and times while numbers are searched, so that they never count as a number. */
const PROTECTED_START = "";
const PROTECTED_BASE = 0xe100;
const PROTECTED_LIMIT = 0x1000;

// ───────── Signature ─────────

/** The signature delimiter of RFC 3676: two hyphens, usually followed by a space. */
const DELIMITER = /^\s*--\s*$/;

/** Where a signature ends: a quoted earlier message or a forwarded header; what follows is body text again. */
const BLOCK_END = [/^\s*>/, /^\s*-{2,}\s*(?:original message|urspr(?:ü|ue)ngliche nachricht|weitergeleitete nachricht|forwarded message)/i, /^\s*(?:on|am)\s.{5,200}\s(?:wrote|schrieb)\b/i, /^\s*(?:from|von):\s/i];

/** Footers that phone apps add; they say nothing about the application. */
const APP_FOOTER = /^\s*(?:sent from my (?:iphone|ipad|android|mobile|phone|samsung)\b.*|gesendet von meinem\b.*|von meinem (?:iphone|ipad|android|handy)\b.*gesendet|get outlook for\b.*)$/i;

/** A sign-off that may be followed by a name on its line ("Mit freundlichen Grüßen i. A. Erika Example"). */
const FULL_SIGN_OFF =
  /^(?:mit (?:freundlichen|besten|herzlichen|lieben|kollegialen) gr(?:ü|ue)(?:ß|ss)en|mit freundlichem gru(?:ß|ss)|(?:freundliche|beste|herzliche|liebe|viele|sch(?:ö|oe)ne|kollegiale) gr(?:ü|ue)(?:ß|ss)e|hochachtungsvoll|(?:best|kind|warm) regards|with (?:kind|best|warm|kindest) regards|yours (?:sincerely|faithfully|truly)|sincerely yours|best wishes)(?![\p{L}\p{N}])[,.!]*/iu;
const MOST_WORDS_AFTER_SIGN_OFF = 8;

/** A short sign-off that counts only when it is the whole line, since "Thanks to your profile …" is a sentence. */
const SHORT_SIGN_OFF = /^(?:thanks|thank you|many thanks|thanks again|best|regards|cheers|sincerely|danke|vielen dank|dankesch(?:ö|oe)n|gr(?:ü|ue)(?:ß|ss)e|gru(?:ß|ss)|lg|vg|mfg|bis bald|bis dann)[\s,.!;:-]*$/iu;
/** A short sign-off only starts a signature when little follows it; further down it is more likely part of the text. */
const MOST_LINES_AFTER_SHORT_SIGN_OFF = 12;

function isBlockEnd(line: string): boolean {
  return BLOCK_END.some((pattern) => pattern.test(line));
}

/** The index of the first line at or after `from` that ends the block, or the number of lines. */
function blockEnd(lines: readonly string[], from: number): number {
  const end = lines.findIndex((line, index) => index >= from && isBlockEnd(line));
  return end === -1 ? lines.length : end;
}

const filled = (lines: readonly string[], from: number, to: number): number => lines.slice(from, to).filter((line) => line.trim() !== "").length;

/** What stays of a line that is a sign-off, and whether it is a short one; undefined when the line is none. */
function signOffOf(line: string): { kept: string; short: boolean } | undefined {
  const trimmed = line.trim();
  if (trimmed.startsWith(">")) return undefined;
  const full = FULL_SIGN_OFF.exec(trimmed);
  if (full) {
    const rest = trimmed.slice(full[0].length).trim();
    if (rest === "" || rest.split(/\s+/).length <= MOST_WORDS_AFTER_SIGN_OFF) return { kept: full[0], short: false };
    return undefined;
  }
  return SHORT_SIGN_OFF.test(trimmed) ? { kept: trimmed, short: true } : undefined;
}

function withoutSignature(lines: readonly string[]): { lines: string[]; found: boolean } {
  const kept: string[] = [];
  let found = false;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (APP_FOOTER.test(line)) {
      found = true;
      at += 1;
      continue;
    }
    const delimiter = DELIMITER.test(line);
    const signOff = delimiter ? undefined : signOffOf(line);
    if (!delimiter && signOff === undefined) {
      kept.push(line);
      at += 1;
      continue;
    }
    const end = blockEnd(lines, at + 1);
    const size = filled(lines, at + 1, end);
    if (signOff?.short && size > MOST_LINES_AFTER_SHORT_SIGN_OFF) {
      kept.push(line);
      at += 1;
      continue;
    }
    if (signOff) kept.push(signOff.kept);
    if (size > 0) {
      kept.push(SIGNATURE_MARK);
      found = true;
      if (end < lines.length) kept.push("");
    }
    at = end;
  }
  return { lines: kept, found };
}

// ───────── Numbers ─────────

/** Characters that separate the groups of a phone number. */
const SEPARATOR = String.raw`[ \t ().\-/]`;
/** What may not stand directly before a number: part of a longer word, number or reference such as `2026-0815` or `4711/0042`. */
const NOT_AFTER = String.raw`(?<![\p{L}\p{N}+\-/.,])`;

const INTERNATIONAL = new RegExp(String.raw`${NOT_AFTER}(?:\+|00)\d(?:${SEPARATOR}*\d){6,14}`, "gu");
const NATIONAL = new RegExp(String.raw`${NOT_AFTER}\(?0(?:${SEPARATOR}*\d){7,13}`, "gu");
const LABELLED = new RegExp(String.raw`(\b(?:tel(?:efon)?|fon|fax|mobil(?:e|funk)?|handy|phone|durchwahl)(?![\p{L}\p{N}])\.?(?:[ \t]*(?:nr|no|number|nummer)\.?)?[ \t]*[:.\-]?[ \t]*)(\+?\(?\d(?:${SEPARATOR}*\d){4,16})`, "giu");

/** A label that says a number is a reference, not a phone number: "Ref. 0815 4711", "Aktenzeichen 0123 456 789". */
const REFERENCE_LABEL = /(?:ref(?:erenz)?|reference|aktenzeichen|az|nr|no|id|case|ticket|vorgang|req(?:uisition)?|bewerbungs-?nummer|stellen-?(?:nummer|id)|job)\.?[ \t:#-]*$/i;
/** A phone label, possibly followed by "Nr.", directly before a number. */
const PHONE_LABEL = /(?:tel|fon|fax|mobil|handy|phone|durchwahl)\p{L}*\.?[ \t:]*(?:nr|no|number|nummer)?\.?[ \t:#-]*$/iu;

const digitsOf = (text: string): string => text.replace(/\D/g, "");

/** Days and times, which look like numbers but are not: `01.12.2026`, `1.12.`, `2026-12-12`, `12/12/2026`, `09.00`. */
const PROTECTED = [/\b\d{1,2}\.[ \t]?\d{1,2}\.[ \t]?\d{2,4}\b/g, /\b\d{4}-\d{2}-\d{2}\b/g, /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, /(?<![\d.])\d{1,2}\.\d{1,2}\.(?!\d)/g, /(?<![\d.])\d{1,2}\.\d{2}(?![\d.])/g];

function protectDates(text: string): { text: string; restore: (text: string) => string } {
  const saved: string[] = [];
  let protectedText = text;
  for (const pattern of PROTECTED) {
    protectedText = protectedText.replace(pattern, (match) => {
      if (saved.length >= PROTECTED_LIMIT) return match;
      saved.push(match);
      return `${PROTECTED_START}${String.fromCharCode(PROTECTED_BASE + saved.length - 1)}`;
    });
  }
  const restore = (redacted: string) => redacted.replace(new RegExp(`${PROTECTED_START}([\\uE100-\\uF0FF])`, "g"), (_whole, index: string) => saved[index.charCodeAt(0) - PROTECTED_BASE] ?? "");
  return { text: protectedText, restore };
}

function redactPhoneNumbers(text: string): { text: string; count: number } {
  let count = 0;
  const removeIf = (keep: boolean, match: string): string => {
    if (keep) return match;
    count += 1;
    return PHONE_MARK;
  };
  let result = text.replace(LABELLED, (_whole, label: string) => {
    count += 1;
    return `${label}${PHONE_MARK}`;
  });
  result = result.replace(INTERNATIONAL, (match) => {
    const bareZeros = match.startsWith("00") && !/[^\d]/.test(match);
    return removeIf(bareZeros, match);
  });
  result = result.replace(NATIONAL, (match, offset: number, whole: string) => {
    const digits = digitsOf(match);
    const separated = /[^\d]/.test(match.replace(/^\(/, ""));
    if (digits.length < 8 || (!separated && (digits.length < 10 || digits.startsWith("00")))) return match;
    const before = whole.slice(Math.max(0, offset - 30), offset);
    return removeIf(REFERENCE_LABEL.test(before) && !PHONE_LABEL.test(before), match);
  });
  return { text: result, count };
}

// ───────── Email addresses and postal addresses ─────────

const EMAIL = /(?:mailto:)?[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;

const NOT_A_CITY = String.raw`(?!(?:Euro|Euros|EUR|CHF|USD|GBP|Dollar|Dollars|Pounds|Franken)(?![\p{L}\p{N}]))`;
const POSTCODE_CITY = String.raw`\d{5}[ \t]+${NOT_A_CITY}\p{Lu}[\p{L}\-]+`;
/** German streets by their typical endings, with a house number and, when it follows, the postcode and city. */
const GERMAN_ADDRESS = new RegExp(String.raw`(?<![\p{L}\p{N}])\p{Lu}[\p{L}\-]*(?:stra(?:ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee)[ \t]+\d{1,4}[ \t]?[a-zA-Z]?(?![\p{L}\p{N}])(?:,?[ \t]*${POSTCODE_CITY})?`, "gu");
const POSTCODE_AND_CITY = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:D-)?${POSTCODE_CITY}`, "gu");
/** English streets: a number, one or two capitalised words and a street word, with the city when a comma follows. */
const ENGLISH_ADDRESS = new RegExp(String.raw`(?<![\p{L}\p{N}])\d{1,5}[ \t]+(?:\p{Lu}[\p{L}'\-]*[ \t]+){1,2}(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?|Drive|Boulevard|Blvd\.?|Square)(?![\p{L}\p{N}])(?:,[ \t]*\p{Lu}[\p{L}\-]+)?`, "gu");

function replaceCounted(text: string, pattern: RegExp, mark: string): { text: string; count: number } {
  let count = 0;
  const replaced = text.replace(pattern, () => {
    count += 1;
    return mark;
  });
  return { text: replaced, count };
}

/**
 * Takes email addresses, phone numbers, the signature and postal addresses out of a mail. The signature starts at a
 * delimiter line (`-- `) or at a sign-off in German or English ("Mit freundlichen Grüßen", "Best regards", short ones such
 * as "Thanks" only when alone on their line and followed by few lines) and runs to the end of the mail or to a quoted
 * earlier message; the sign-off itself stays. Phone footers such as "Sent from my iPhone" go too. Numbers are found by
 * their shape (a `+` or `00` prefix, or a leading `0` with enough digits) and after labels such as "Tel." or "Phone";
 * days, times, years and numbers after a reference label ("Ref.", "Aktenzeichen") stay. Postal addresses are matched
 * best effort by German and English street endings and by a five-digit postcode before a city.
 *
 * Names in the text are not recognised and stay. The result is meant to be shown to the user for checking.
 */
export function redactMail(mail: string): MailRedaction {
  const normalised = mail.replace(/\r\n?/g, "\n").replace(/[-]/g, "");
  const { lines, found } = withoutSignature(normalised.split("\n"));
  const dates = protectDates(lines.join("\n"));
  const emails = replaceCounted(dates.text, EMAIL, EMAIL_MARK);
  const phones = redactPhoneNumbers(emails.text);
  const restored = dates.restore(phones.text);
  let postalAddresses = 0;
  let text = restored;
  for (const pattern of [GERMAN_ADDRESS, POSTCODE_AND_CITY, ENGLISH_ADDRESS]) {
    const next = replaceCounted(text, pattern, ADDRESS_MARK);
    text = next.text;
    postalAddresses += next.count;
  }
  return { text: text.trim(), removed: { emailAddresses: emails.count, phoneNumbers: phones.count, postalAddresses, signature: found } };
}
