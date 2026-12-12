import { foldText } from "./text.js";

/** Where a quote was found: character offsets into the posting text, `end` exclusive. */
export interface QuoteRange {
  start: number;
  end: number;
}

/** Text in a comparable form, with the offset in the original text of every character. */
interface ComparableText {
  text: string;
  starts: number[];
  ends: number[];
}

const QUOTE_MARKS = new Map<string, string>([
  ...Array.from("‘’‚‛′`´", (mark): [string, string] => [mark, "'"]),
  ...Array.from("“”„‟«»″", (mark): [string, string] => [mark, '"']),
]);
const DASHES = new Set(Array.from("‐‑‒–—―−﹘﹣－"));
const INVISIBLE = new Set(Array.from("­​‌‍⁠﻿"));
const WHITESPACE = /^\s$/u;
const LINE_BREAK = /[\n\r\u2028\u2029]/u;

/**
 * `joinHyphenation` drops "-" plus a line break between two letters ("Ent-\nwicklung" -> "entwicklung").
 * Without it, the hyphen stays and the line break goes ("Open-\nSource" -> "open-source").
 */
function comparable(text: string, joinHyphenation: boolean): ComparableText {
  const chars = Array.from(text);
  const offsets: number[] = [];
  let offset = 0;
  for (const char of chars) {
    offsets.push(offset);
    offset += char.length;
  }
  offsets.push(offset);

  const result: ComparableText = { text: "", starts: [], ends: [] };
  const push = (value: string, from: number, to: number): void => {
    for (const unit of value) {
      result.text += unit;
      result.starts.push(from);
      result.ends.push(to);
    }
  };

  let index = 0;
  while (index < chars.length) {
    const char = chars[index] ?? "";
    const from = offsets[index] ?? 0;
    if (INVISIBLE.has(char)) {
      index += 1;
      continue;
    }
    if (WHITESPACE.test(char)) {
      let last = index;
      while (last + 1 < chars.length && WHITESPACE.test(chars[last + 1] ?? "")) last += 1;
      if (!result.text.endsWith(" ")) push(" ", from, offsets[last + 1] ?? from);
      index = last + 1;
      continue;
    }
    if (DASHES.has(char) || char === "-") {
      let last = index;
      while (last + 1 < chars.length && WHITESPACE.test(chars[last + 1] ?? "")) last += 1;
      const breaksLine = last > index && LINE_BREAK.test(chars.slice(index + 1, last + 1).join(""));
      const afterLetter = /\p{L}$/u.test(result.text.slice(-2));
      const beforeLetter = /^\p{L}$/u.test(chars[last + 1] ?? "");
      if (breaksLine && afterLetter && beforeLetter) {
        if (!joinHyphenation) push("-", from, offsets[index + 1] ?? from);
        index = last + 1;
        continue;
      }
      push("-", from, offsets[index + 1] ?? from);
      index += 1;
      continue;
    }
    push(QUOTE_MARKS.get(char) ?? foldText(char), from, offsets[index + 1] ?? from);
    index += 1;
  }
  return result;
}

/**
 * Finds where `quote` occurs literally in `text`, or null. The comparison ignores case, accents,
 * whitespace and line breaks, a word hyphenated at a line break, curly versus straight quotes and
 * the type of dash. A changed, added or missing word is not a match; an empty quote never matches.
 * The range covers the matched characters of the original `text`, first occurrence.
 */
export function findQuote(text: string, quote: string): QuoteRange | null {
  for (const joinHyphenation of [true, false]) {
    const needle = comparable(quote, joinHyphenation).text.trim();
    if (needle === "") return null;
    const haystack = comparable(text, joinHyphenation);
    const at = haystack.text.indexOf(needle);
    if (at !== -1) {
      const start = haystack.starts[at];
      const end = haystack.ends[at + needle.length - 1];
      if (start !== undefined && end !== undefined) return { start, end };
    }
  }
  return null;
}
