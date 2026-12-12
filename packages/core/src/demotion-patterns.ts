import { JobRadarError } from "./errors.js";
import { foldText } from "./text.js";

/**
 * A requirement that tends to lead nowhere for the user, kept as data like a role preset. A posting text
 * matches it when one of `patterns` matches. Patterns are regular expressions (without delimiters) that are
 * matched against the text without accents ("Führung" -> "fuhrung") and without regard to case, so write
 * them in plain letters. `weight` is the percent a match takes off a fit; `enabled` switches the entry
 * on or off without removing it.
 */
export interface DemotionPattern {
  /** Lower case letters, digits and hyphens. */
  id: string;
  label: string;
  patterns: readonly string[];
  /** A whole number from 1 to `DEMOTION_WEIGHT_MAX`. */
  weight: number;
  enabled: boolean;
}

/** The most one entry may take off a fit, in percent: a demotion never hides a posting. */
export const DEMOTION_WEIGHT_MAX = 30;
/** The weight a new entry starts with. */
export const DEFAULT_DEMOTION_WEIGHT = 10;
/** The fewest characters a pattern has: shorter ones match inside too many words. */
export const MIN_PATTERN_LENGTH = 3;
/** The most characters a pattern has. */
export const MAX_PATTERN_LENGTH = 200;

/** Invented sentences without any requirement wording, in English and German, that the breadth check tries a pattern on. */
const BREADTH_PROBES: readonly string[] = [
  "we are looking for someone to join the team in the new year",
  "wir suchen eine person fur unser team in berlin",
  "the office is open from monday to friday",
  "bitte senden sie ihre unterlagen per formular",
  "responsibilities include planning and reviewing the work",
  "ihre aufgaben umfassen die planung und die abstimmung",
  "what we offer: flexible hours and 30 days of leave",
  "1234 5678 90",
];
/** A pattern that matches this many of the probes (or the empty text) would demote nearly every posting. */
const BROAD_AT = 3;

/** Why a pattern is refused. `detail` carries the engine's message for `invalid`. */
export interface PatternProblem {
  code: "empty" | "too-short" | "too-long" | "invalid" | "too-broad";
  detail?: string;
}

/** Whether `pattern` can be kept, and if not, the reason. A pattern is empty, shorter than `MIN_PATTERN_LENGTH`, longer than `MAX_PATTERN_LENGTH`, not a regular expression, or too broad (matches the empty text or at least three of a few unrelated sentences). */
export function patternProblem(pattern: string): PatternProblem | undefined {
  const text = pattern.trim();
  if (text === "") return { code: "empty" };
  if (text.length > MAX_PATTERN_LENGTH) return { code: "too-long" };
  let expression: RegExp;
  try {
    expression = new RegExp(text, "i");
  } catch (error) {
    return { code: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }
  if (expression.test("") || BREADTH_PROBES.filter((probe) => expression.test(probe)).length >= BROAD_AT) return { code: "too-broad" };
  if (text.length < MIN_PATTERN_LENGTH) return { code: "too-short" };
  return undefined;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const FIELDS = new Set(["id", "label", "patterns", "weight", "enabled"]);

function invalid(detail: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Invalid demotion patterns: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasonOf({ code, detail }: PatternProblem): string {
  switch (code) {
    case "empty":
      return "is empty";
    case "too-short":
      return `is shorter than ${MIN_PATTERN_LENGTH} characters`;
    case "too-long":
      return `is longer than ${MAX_PATTERN_LENGTH} characters`;
    case "invalid":
      return `is not a regular expression (${detail ?? "unknown error"})`;
    case "too-broad":
      return "is too broad: it matches almost any text";
  }
}

/** Demotion patterns from untrusted JSON, for example the user's local data or a backup file. Throws `INVALID_CONFIG` for the first fault. */
export function parseDemotionPatterns(input: unknown): DemotionPattern[] {
  if (!Array.isArray(input)) throw invalid("expected a list");
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const where = `entry ${index + 1}`;
    if (!isRecord(entry)) throw invalid(`${where} is not an object`);
    for (const field of Object.keys(entry)) if (!FIELDS.has(field)) throw invalid(`${where} has the unknown field "${field}"`);
    const { id, label, patterns, weight, enabled } = entry;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw invalid(`${where} needs an id of lower case letters, digits and hyphens`);
    if (seen.has(id)) throw invalid(`the id "${id}" is used twice`);
    seen.add(id);
    if (typeof label !== "string" || label.trim() === "") throw invalid(`${where} needs a label`);
    if (!Array.isArray(patterns) || patterns.length === 0 || patterns.some((pattern) => typeof pattern !== "string")) throw invalid(`${where}: patterns must be a non-empty list of strings`);
    const kept = (patterns as string[]).map((pattern) => pattern.trim());
    for (const pattern of kept) {
      const problem = patternProblem(pattern);
      if (problem) throw invalid(`${where}: the pattern "${pattern}" ${reasonOf(problem)}`);
    }
    if (typeof weight !== "number" || !Number.isInteger(weight) || weight < 1 || weight > DEMOTION_WEIGHT_MAX) throw invalid(`${where}: weight must be a whole number from 1 to ${DEMOTION_WEIGHT_MAX}`);
    if (typeof enabled !== "boolean") throw invalid(`${where}: enabled must be true or false`);
    return { id, label: label.trim(), patterns: kept, weight, enabled };
  });
}

/** A stretch of the original text: `start` is included, `end` is not. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * Where the patterns match in `text`, as ranges of the original text in order, overlapping or touching stretches
 * joined. Matching ignores case and accents like the role presets. A pattern that cannot be compiled matches nothing.
 */
export function findPatternMatches(text: string, patterns: readonly string[]): TextRange[] {
  // Fold character by character, so that every folded position maps back to the character it came from.
  let folded = "";
  const from: number[] = [];
  const to: number[] = [];
  let offset = 0;
  for (const character of text) {
    const piece = foldText(character);
    for (let index = 0; index < piece.length; index += 1) {
      from.push(offset);
      to.push(offset + character.length);
    }
    folded += piece;
    offset += character.length;
  }
  const found: TextRange[] = [];
  for (const pattern of patterns) {
    let expression: RegExp;
    try {
      expression = new RegExp(pattern, "gi");
    } catch {
      continue;
    }
    for (let match = expression.exec(folded); match !== null; match = expression.exec(folded)) {
      if (match[0] === "") {
        expression.lastIndex += 1;
        continue;
      }
      const start = from[match.index];
      const end = to[match.index + match[0].length - 1];
      if (start !== undefined && end !== undefined) found.push({ start, end });
    }
  }
  found.sort((a, b) => a.start - b.start || a.end - b.end);
  const joined: TextRange[] = [];
  for (const range of found) {
    const last = joined[joined.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else joined.push({ ...range });
  }
  return joined;
}
