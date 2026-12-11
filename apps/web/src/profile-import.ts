import { parseProfile, PROFILE_SCHEMA_VERSION, type AiTaskSettings, type Profile, type ProfileMaster } from "@job-radar/core";
import type { AiKeyProvider } from "./ai-keys.js";
import { aiChoiceProblem } from "./ai-task-settings.js";
import type { AiProviderId } from "@job-radar/core";

/** The lists of facts of a profile, in the order the review shows them. */
export const FACT_LISTS = ["positions", "skills", "languages", "education", "certifications", "contact"] as const satisfies readonly (keyof ProfileMaster)[];
export type FactList = (typeof FACT_LISTS)[number];

/** What the CV import can run with: the provider and model of the CV extraction task, or why it cannot run. */
export type CvExtractionPlan =
  | { ready: true; provider: Exclude<AiKeyProvider, "openai">; model: string }
  | { ready: false; reason: "off" | "not-set-up" | "missing-capability" };

/** Whether the CV extraction task, as the user set it up on the AI tasks page, can run now. */
export function cvExtractionPlan(settings: AiTaskSettings, configured: ReadonlySet<AiProviderId>): CvExtractionPlan {
  const { enabled, provider, model } = settings["cv-extraction"];
  if (!enabled) return { ready: false, reason: "off" };
  const problem = aiChoiceProblem("cv-extraction", provider, configured);
  if (problem) return { ready: false, reason: problem.reason };
  // The browser model only embeds; it is already excluded by the capability check above.
  return provider === "browser" ? { ready: false, reason: "missing-capability" } : { ready: true, provider, model };
}

/** The facts as the user confirmed them: the `uncertain` marks of the review are gone. */
export function confirmedMaster(master: ProfileMaster): ProfileMaster {
  const confirmed = (facts: readonly object[]) => facts.map((fact) => Object.fromEntries(Object.entries(fact).filter(([key]) => key !== "uncertain")));
  return Object.fromEntries(FACT_LISTS.map((list) => [list, confirmed(master[list])])) as unknown as ProfileMaster;
}

/** The profile to save after a review, and how many references of role variants to facts the review took out. */
export interface ReviewedProfile {
  profile: Profile;
  droppedReferences: number;
}

/**
 * The profile that results from a confirmed review. Without a stored profile it is a new one with `newId`. With one, it
 * keeps the stored `profileId` and its variants and replaces the facts: a variant never holds facts, so a reference to
 * a fact the review removed or that the new CV does not have is dropped. Keeping the id means the store never sees a
 * profile with another id, which it would replace without asking. Throws `INVALID_PROFILE` for a fact the profile
 * format does not accept; the message names the field, not its value.
 */
export function profileFromReview(stored: Profile | undefined, master: ProfileMaster, newId: string): ReviewedProfile {
  const facts = confirmedMaster(master);
  if (!stored) {
    return { profile: parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: newId, profileVersion: 1, master: facts, variants: [] }), droppedReferences: 0 };
  }
  const ids = new Set(FACT_LISTS.flatMap((list) => facts[list].map(({ id }) => id)));
  let droppedReferences = 0;
  const variants = stored.variants.map((variant) => {
    const factIds = variant.factIds.filter((id) => ids.has(id));
    droppedReferences += variant.factIds.length - factIds.length;
    return { ...variant, factIds };
  });
  return { profile: parseProfile({ ...stored, master: facts, variants }), droppedReferences };
}
