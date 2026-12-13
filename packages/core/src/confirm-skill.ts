import { JobRadarError } from "./errors.js";
import { addSkillFact, type Profile } from "./profile.js";
import type { ProfileStore } from "./profile-store.js";

/** What `confirmSuggestedSkill` returns. */
export interface ConfirmedSkill {
  /** The profile as stored now. */
  profile: Profile;
  /** The id of the skill fact. */
  factId: string;
  /** False when the stored profile already listed the skill: nothing was written and the version did not change. */
  added: boolean;
}

/**
 * Adds a skill the user confirmed to the master profile in the store. The stored profile is read again first, so a
 * change made elsewhere since the page loaded is kept; a skill it already lists is not added twice. Adding saves the
 * profile once, which raises `profileVersion` by one, so that explanations and matches cached for the earlier profile
 * are not used any more. The role variants are not changed. Fails with `INVALID_PROFILE` when no profile is stored or
 * the name is not a skill name, and with what the store throws when it cannot be read or written.
 */
export async function confirmSuggestedSkill(store: ProfileStore, name: string): Promise<ConfirmedSkill> {
  const current = await store.load();
  if (!current) throw new JobRadarError("INVALID_PROFILE", "There is no saved profile to add the skill to.");
  const { profile, factId, added } = addSkillFact(current, name);
  if (!added) return { profile: current, factId, added };
  return { profile: await store.save(profile), factId, added };
}
