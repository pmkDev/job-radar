import { DEMOTION_WEIGHT_MAX, matchPatterns, type DemotionPattern } from "./demotion-patterns.js";

/** The most the demotion patterns take off a fit together, in percent: a pattern demotes a posting and never hides it. */
export const PATTERN_PENALTY_CAP = DEMOTION_WEIGHT_MAX;
/** The most characters of one matched stretch an explanation quotes; a longer match is cut and ends in an ellipsis. */
export const MAX_MATCH_EXCERPT_CHARS = 120;
/** The most matched stretches an explanation quotes for one pattern. */
export const MAX_EXCERPTS_PER_PATTERN = 3;

/** One active pattern that matched: its weight (percent) and the text it matched, as quoted from the posting. */
export interface PatternMatchLine {
  id: string;
  label: string;
  weight: number;
  excerpts: string[];
}

/** What the active demotion patterns do to one posting. */
export interface PatternAssessment {
  /** Whether the posting's text was available. Without it no pattern is applied and the penalty is 0. */
  textLoaded: boolean;
  /** How many patterns were switched on. */
  active: number;
  /** Percent taken off the fit, a whole number from 0 to `PATTERN_PENALTY_CAP`. */
  penalty: number;
  /** True when the weights of the matches added up to more than the cap. */
  capped: boolean;
  /** The patterns that matched, in the order of the list. */
  matches: PatternMatchLine[];
}

function excerptOf(text: string, start: number, end: number): string {
  const found = text.slice(start, end).replace(/\s+/g, " ").trim();
  return found.length > MAX_MATCH_EXCERPT_CHARS ? `${found.slice(0, MAX_MATCH_EXCERPT_CHARS - 1)}…` : found;
}

/**
 * The penalty the active demotion patterns give a posting, found by matching them deterministically against `text`. Every
 * pattern that matches costs its weight once, however often it matches; the sum is capped at `PATTERN_PENALTY_CAP`. A switched-off
 * pattern is ignored. Without a text (`undefined`: not loaded) or without an active pattern the penalty is 0, so the score is unchanged.
 * Only the first `MAX_MATCH_TEXT` characters are searched (see `matchPatterns`).
 */
export function assessPatterns(text: string | undefined, patterns: readonly DemotionPattern[]): PatternAssessment {
  const enabled = patterns.filter((pattern) => pattern.enabled);
  const textLoaded = text !== undefined;
  const matches: PatternMatchLine[] = [];
  if (text !== undefined) {
    for (const pattern of enabled) {
      const { ranges } = matchPatterns(text, pattern.patterns);
      if (ranges.length === 0) continue;
      const excerpts = [...new Set(ranges.map(({ start, end }) => excerptOf(text, start, end)))].filter((excerpt) => excerpt !== "").slice(0, MAX_EXCERPTS_PER_PATTERN);
      matches.push({ id: pattern.id, label: pattern.label, weight: pattern.weight, excerpts });
    }
  }
  const sum = matches.reduce((points, match) => points + match.weight, 0);
  return { textLoaded, active: enabled.length, penalty: Math.min(PATTERN_PENALTY_CAP, sum), capped: sum > PATTERN_PENALTY_CAP, matches };
}

/**
 * The total score of a fit with the employer risk penalty and the pattern penalty, which combine multiplicatively:
 * total = fit × (1 − risk) × (1 − pattern), rounded to a whole number. Each penalty is a percentage from 0 to 100.
 */
export function combinedTotal(fit: number, riskPenalty: number, patternPenalty: number): number {
  return Math.round((fit * (100 - riskPenalty) * (100 - patternPenalty)) / 10000);
}
