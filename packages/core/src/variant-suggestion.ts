import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { generateStructured, type AiProvider } from "./ai-provider.js";
import { JobRadarError } from "./errors.js";
import { languageName, LANGUAGE_CODE } from "./language.js";
import { MAX_PROFILE_VARIANTS, parseProfile, suggestionFactIds, PROFILE_SCHEMA_VERSION, SENIORITY_LEVELS, type ProfileMaster, type ProfileVariant } from "./profile.js";
import { buildVariantSuggestionsPrompt, variantSuggestionsSchema, VARIANT_SUGGESTIONS_PROMPT_VERSION, type VariantSuggestionEstimates } from "./prompts/variant-suggestions.js";
import { REGIONS } from "./regions.js";
import { ROLE_PRESETS } from "./roles.js";

/** An id for a variant: the label in lower case letters and hyphens, made unique among `taken`. */
export function variantIdFor(label: string, taken: ReadonlySet<string>): string {
  const base = label.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "variant";
  let id = base;
  for (let number = 2; taken.has(id); number += 1) id = `${base}-${number}`;
  return id;
}

export interface SuggestVariantsOptions {
  /** The pinned model id of the CV extraction task, which also proposes variants. */
  model: string;
  /** The facts the suggestions build on. They go to the provider, without contact details, and nowhere else: not into errors, logs or telemetry. */
  master: ProfileMaster;
  /** The variants the profile has: a suggestion gets an id that none of them uses, and one that repeats a label of theirs (ignoring case) is dropped. */
  existing?: readonly ProfileVariant[];
  /** The seniority and years of experience the CV import estimated, if the app still has them. They only guide the suggested seniority; they are not facts and are never stored. */
  estimates?: VariantSuggestionEstimates;
  /** The UI language as a code such as `en` or `de`: the language the model composes its own text in. */
  uiLanguage: string;
}

/** What `suggestVariants` returns: variants for the user to accept, edit or discard. Nothing of it is saved by the function. */
export interface VariantSuggestions {
  /** Valid variants with new ids; each refers to facts of the master part only. At most as many as the profile still has room for. */
  variants: ProfileVariant[];
  /** How many suggestions were left out: not valid, built on no known fact, or repeating the label of an existing variant or an earlier suggestion. */
  dropped: number;
  /** How many references to unknown facts were taken out of the suggestions that were kept. */
  removedReferences: number;
  /** The prompt version these suggestions were made with, for cache keys. */
  promptVersion: string;
  /** True when the first answer was invalid and the repair attempt produced the suggestions. */
  repaired: boolean;
}

type Fields = Record<string, unknown>;

const MAX_SKILLS = 8;

function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null ? (value as Fields) : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** Each text once, in order, ignoring case. */
function distinct(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => !seen.has(value.toLowerCase()) && !!seen.add(value.toLowerCase()));
}

/**
 * Plans the one call of `suggestVariants` for the cost guard, priced with the model of the setting; it runs under the
 * CV extraction task. The caller asks the user when the plan needs confirmation and does not call `suggestVariants`
 * when the task is switched off. Fails with `INVALID_OPTION` for the same input as `suggestVariants`.
 */
export function planVariantSuggestions(setting: AiTaskSetting, options: Omit<SuggestVariantsOptions, "model">): BulkOperationPlan {
  const { master, uiLanguage, estimates } = options;
  const existing = options.existing ?? [];
  const count = MAX_PROFILE_VARIANTS - existing.length;
  if (count < 1) throw new JobRadarError("INVALID_OPTION", `A profile holds at most ${MAX_PROFILE_VARIANTS} variants; there is no room for a suggestion`);
  if (suggestionFactIds(master).size === 0) throw new JobRadarError("INVALID_OPTION", "The profile has no facts to suggest variants from");
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");
  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildVariantSuggestionsPrompt({ master, existing, count, ...(estimates ? { estimates } : {}), uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  return planBulkOperation(setting, {
    task: "cv-extraction",
    calls: 1,
    inputCharsPerCall: prompt.length + JSON.stringify(variantSuggestionsSchema(count)).length,
    outputCharsPerCall: 600 * count,
  });
}

/**
 * Proposes role variants for a master profile with the given provider. The answer must follow the output schema; an
 * invalid answer gets one repair attempt, then the call fails with `INVALID_MODEL_OUTPUT`. A suggestion is then
 * checked like a stored variant: references to facts the master part does not have are taken out, a suggestion that
 * keeps no fact or does not parse as a variant is dropped, and a suggestion never changes a fact. Region and role
 * preset ids are the core's own ids. Ids are new and free among `existing`; a suggestion whose label repeats an existing
 * variant's or an earlier suggestion's (ignoring case) is dropped. At most as many suggestions come back as the profile
 * has room for.
 *
 * Nothing is saved. The facts appear in no error message of this function.
 * Fails with `INVALID_OPTION` for a master part without facts, no room for another variant, or a malformed language
 * code, and with `UNSUPPORTED_CAPABILITY` when the provider cannot do structured output.
 */
export async function suggestVariants(provider: AiProvider, options: SuggestVariantsOptions): Promise<VariantSuggestions> {
  const { model, master, uiLanguage, estimates } = options;
  const existing = options.existing ?? [];
  const count = MAX_PROFILE_VARIANTS - existing.length;
  if (count < 1) throw new JobRadarError("INVALID_OPTION", `A profile holds at most ${MAX_PROFILE_VARIANTS} variants; there is no room for a suggestion`);
  const factIds = suggestionFactIds(master);
  if (factIds.size === 0) throw new JobRadarError("INVALID_OPTION", "The profile has no facts to suggest variants from");
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");

  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildVariantSuggestionsPrompt({ master, existing, count, ...(estimates ? { estimates } : {}), uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  const { value, repaired } = await generateStructured(provider, { model, prompt, schema: variantSuggestionsSchema(count) });

  const taken = new Set(existing.map(({ id }) => id));
  const labels = new Set(existing.map(({ label }) => label.trim().toLowerCase()));
  const variants: ProfileVariant[] = [];
  let dropped = 0;
  let removedReferences = 0;
  const answered = fields(value)["variants"];
  for (const entry of Array.isArray(answered) ? answered : []) {
    const suggestion = fields(entry);
    const referenced = distinct(strings(suggestion["factIds"]));
    const known = referenced.filter((id) => factIds.has(id));
    if (known.length === 0) {
      dropped += 1;
      continue;
    }
    const label = String(suggestion["label"]).trim();
    if (labels.has(label.toLowerCase())) {
      dropped += 1;
      continue;
    }
    const regions = strings(suggestion["regions"]).filter((id) => REGIONS.some((region) => region.id === id));
    const presets = strings(suggestion["rolePresets"]).filter((id) => ROLE_PRESETS.some((preset) => preset.id === id));
    const weights = (Array.isArray(suggestion["skillWeights"]) ? suggestion["skillWeights"] : []).map(fields);
    const skills = distinct(weights.map((weight) => String(weight["skill"]).trim()));
    const candidate: ProfileVariant = {
      id: variantIdFor(label, taken),
      label,
      targetRole: String(suggestion["targetRole"]).trim(),
      rolePresets: distinct(presets),
      skillWeights: skills.slice(0, MAX_SKILLS).map((skill) => ({ skill, weight: Number(weights.find((weight) => String(weight["skill"]).trim().toLowerCase() === skill.toLowerCase())?.["weight"]) })),
      conditions: regions.length > 0 ? { regions: distinct(regions) } : {},
      ...(strings(suggestion["seniority"]).length > 0 ? { seniority: SENIORITY_LEVELS.filter((level) => strings(suggestion["seniority"]).includes(level)) } : {}),
      factIds: known,
    };
    try {
      parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: "draft", profileVersion: 1, master, variants: [candidate] });
    } catch (error) {
      if (!(error instanceof JobRadarError && error.code === "INVALID_PROFILE")) throw error;
      dropped += 1;
      continue;
    }
    removedReferences += referenced.length - known.length;
    taken.add(candidate.id);
    labels.add(label.toLowerCase());
    variants.push(candidate);
  }
  return { variants, dropped, removedReferences, promptVersion: VARIANT_SUGGESTIONS_PROMPT_VERSION, repaired };
}
