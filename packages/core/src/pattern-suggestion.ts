import { DEFAULT_DEMOTION_WEIGHT, MAX_PATTERN_LENGTH, parseDemotionPatterns, patternProblem, type DemotionPattern, type PatternProblem } from "./demotion-patterns.js";
import { JobRadarError } from "./errors.js";
import { variantIdFor } from "./variant-suggestion.js";

/** The most patterns one suggestion holds. */
export const MAX_SUGGESTED_PATTERNS = 3;

/** One pattern of a suggestion that cannot be kept, with the reason. */
export interface SuggestedPatternProblem {
  pattern: string;
  code: PatternProblem["code"];
  detail?: string;
}

/**
 * A demotion pattern the model proposes from a recurring reason in the rejections. It is only a proposal: it is in no list,
 * so it has no effect on any score, until `acceptSuggestion` adds it to the user's list.
 */
export interface PatternSuggestion {
  /** Identifies the suggestion by its patterns (case and order ignored), so that an ignored one is recognised in a later summary. */
  key: string;
  label: string;
  patterns: string[];
  /** The patterns that cannot be used; a suggestion with any is `usable: false` and cannot be accepted. */
  problems: SuggestedPatternProblem[];
  usable: boolean;
}

/** The key of a set of patterns: trimmed, lower case, sorted, so that the same patterns in another order or case give the same key. */
export function patternSetKey(patterns: readonly string[]): string {
  return [...new Set(patterns.map((pattern) => pattern.trim().toLowerCase()).filter((pattern) => pattern !== ""))].sort().join("\n");
}

/** A suggestion from the model's raw proposal, or undefined when it proposes no pattern. Never throws: a pattern that cannot be kept is listed in `problems`. */
export function patternSuggestionFrom(label: string, patterns: readonly string[]): PatternSuggestion | undefined {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (pattern === "" || seen.has(pattern.toLowerCase())) continue;
    seen.add(pattern.toLowerCase());
    kept.push(pattern.length > MAX_PATTERN_LENGTH + 50 ? pattern.slice(0, MAX_PATTERN_LENGTH + 50) : pattern);
  }
  if (kept.length === 0) return undefined;
  const shown = kept.slice(0, MAX_SUGGESTED_PATTERNS);
  const problems = shown.flatMap((pattern): SuggestedPatternProblem[] => {
    const problem = patternProblem(pattern);
    return problem ? [{ pattern, code: problem.code, ...(problem.detail === undefined ? {} : { detail: problem.detail }) }] : [];
  });
  return { key: patternSetKey(shown), label: label.trim(), patterns: shown, problems, usable: problems.length === 0 };
}

/** The suggestions still worth showing: not ignored, and not already a pattern of the list (the same patterns). */
export function pendingSuggestions<T extends { suggestion?: PatternSuggestion | undefined }>(themes: readonly T[], ignored: ReadonlySet<string>, list: readonly DemotionPattern[]): T[] {
  const inList = new Set(list.map(({ patterns }) => patternSetKey(patterns)));
  return themes.filter(({ suggestion }) => suggestion !== undefined && !ignored.has(suggestion.key) && !inList.has(suggestion.key));
}

/**
 * The list with the suggestion added as a new entry that is switched on, with the default weight and an id not yet used.
 * The entry is checked like any other (`parseDemotionPatterns`). Fails with `INVALID_OPTION` for a suggestion that is not usable,
 * and with `INVALID_OPTION` when the list already holds these patterns.
 */
export function acceptSuggestion(list: readonly DemotionPattern[], suggestion: PatternSuggestion, fallbackLabel: string): DemotionPattern[] {
  if (!suggestion.usable || suggestion.patterns.length === 0) throw new JobRadarError("INVALID_OPTION", "This suggestion has a pattern that cannot be used, so it cannot be accepted");
  if (list.some(({ patterns }) => patternSetKey(patterns) === suggestion.key)) throw new JobRadarError("INVALID_OPTION", "The list already holds these patterns");
  const label = suggestion.label !== "" ? suggestion.label : fallbackLabel.trim();
  const entry: DemotionPattern = { id: variantIdFor(label, new Set(list.map(({ id }) => id))), label, patterns: [...suggestion.patterns], weight: DEFAULT_DEMOTION_WEIGHT, enabled: true };
  return parseDemotionPatterns([...list, entry]);
}
