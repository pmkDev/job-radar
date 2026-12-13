import { DEFAULT_DEMOTION_WEIGHT, DEMOTION_WEIGHT_MAX, patternProblem, variantIdFor, type DemotionPattern, type PatternProblem } from "@job-radar/core";

/** A demotion pattern while the user edits it: the patterns are one per line as typed, the weight as typed. */
export interface PatternForm {
  /** The id of the entry being edited; none for a new entry. */
  id?: string;
  label: string;
  /** One regular expression per line. */
  patterns: string;
  weight: string;
  /** Kept from the entry being edited; a new entry starts on. */
  enabled: boolean;
}

/** Why a form cannot be saved yet; the page words each code in its language. `detail` names the offending pattern. */
export interface PatternFormProblem {
  field: "label" | "patterns" | "weight";
  code: "empty" | PatternProblem["code"] | "weight-range" | "pattern-twice";
  detail?: string;
}

/** The form of an entry that does not exist yet. */
export function emptyPatternForm(): PatternForm {
  return { label: "", patterns: "", weight: String(DEFAULT_DEMOTION_WEIGHT), enabled: true };
}

/** The form that edits `entry`. */
export function formOfPattern(entry: DemotionPattern): PatternForm {
  return { id: entry.id, label: entry.label, patterns: entry.patterns.join("\n"), weight: String(entry.weight), enabled: entry.enabled };
}

/** The patterns of a form's text: one per line, trimmed, blank lines dropped. */
export function patternLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * The entry a form describes, or every reason it cannot be saved. A new entry gets an id built from its label that is
 * not in `takenIds`. A line is judged by `patternProblem`: empty text, a text that is no regular expression, or one that is
 * too short or too broad is refused with its reason and is never dropped silently.
 */
export function patternFromForm(form: PatternForm, takenIds: ReadonlySet<string>): { entry: DemotionPattern } | { problems: PatternFormProblem[] } {
  const problems: PatternFormProblem[] = [];
  const label = form.label.trim();
  if (label === "") problems.push({ field: "label", code: "empty" });
  const patterns = patternLines(form.patterns);
  if (patterns.length === 0) problems.push({ field: "patterns", code: "empty" });
  const seen = new Set<string>();
  for (const pattern of patterns) {
    const problem = patternProblem(pattern);
    if (problem) problems.push({ field: "patterns", code: problem.code, detail: problem.code === "invalid" && problem.detail ? `${pattern}: ${problem.detail}` : pattern });
    else if (seen.has(pattern)) problems.push({ field: "patterns", code: "pattern-twice", detail: pattern });
    seen.add(pattern);
  }
  const weightText = form.weight.trim();
  const weight = Number(weightText);
  if (weightText === "" || !Number.isInteger(weight) || weight < 1 || weight > DEMOTION_WEIGHT_MAX) problems.push({ field: "weight", code: "weight-range" });
  if (problems.length > 0) return { problems };
  return { entry: { id: form.id ?? variantIdFor(label, takenIds), label, patterns, weight, enabled: form.enabled } };
}
