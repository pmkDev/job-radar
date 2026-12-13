import type { FactsDraft, ProfileDraft, VariantSuggestionEstimates } from "@job-radar/core";
import type { FactList } from "./profile-import.js";

/** A fact while it is reviewed: the profile's fields are read and written by name, and the format check is left to the profile parser at save. */
export type FactRecord = { id: string; uncertain?: boolean; [field: string]: unknown };
export type Reviewed = Record<FactList, FactRecord[]>;

/**
 * What the profile page keeps while the settings dialog is closed, in memory of the running page only: nothing is
 * written to the browser's storage, and a reload drops it. It holds a review in progress (the extracted facts, with
 * what the user already corrected) and the estimates of the last saved CV import.
 */
export interface ProfileSession {
  /** A review that was neither saved nor discarded; the page shows it again when the dialog reopens. */
  review?: KeptReview | undefined;
  /** What the last CV import estimated, for the profile with this id. Role variant suggestions use it; it is never stored as a fact. */
  estimates?: { profileId: string; values: VariantSuggestionEstimates } | undefined;
}

/** The state of a review, as the page needs it to continue where the user stopped. */
export interface KeptReview {
  draft?: ProfileDraft | undefined;
  added?: FactsDraft | undefined;
  /** The version of the saved profile the new facts were extracted against. */
  baseVersion?: number | undefined;
  /** The version of the saved profile whose facts the user agreed to replace. */
  replaceVersion?: number | undefined;
  facts: Reviewed;
}

export const newProfileSession = (): ProfileSession => ({});

/** The estimates for suggesting variants of the profile with this id; none when they belong to another profile. */
export function estimatesFor(session: ProfileSession | undefined, profileId: string): VariantSuggestionEstimates | undefined {
  return session?.estimates?.profileId === profileId ? session.estimates.values : undefined;
}

/** The estimates of a draft that the user may have seen, as values for suggestions; undefined when the draft has none. */
export function estimatesOf(draft: ProfileDraft | undefined): VariantSuggestionEstimates | undefined {
  if (!draft?.seniority && !draft?.yearsOfExperience) return undefined;
  return { ...(draft.seniority ? { seniority: draft.seniority.value } : {}), ...(draft.yearsOfExperience ? { yearsOfExperience: draft.yearsOfExperience.value } : {}) };
}
