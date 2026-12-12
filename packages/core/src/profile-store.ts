import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { parseProfile, PROFILE_SCHEMA_VERSION, type Profile } from "./profile.js";

/** Where the user's profile is kept. A browser keeps one profile; `profileId` tells profiles apart in an export. */
export interface ProfileStore {
  /**
   * The stored profile, or undefined when none is stored. A stored value that is damaged or was written by a newer
   * schema version rejects with `INVALID_PROFILE` and stays as it is: it is reported, never repaired or replaced.
   */
  load(): Promise<Profile | undefined>;
  /**
   * Stores `profile` and returns it as stored, with `profileVersion` raised: one above the higher of the stored
   * version and the given one, so the version never goes back and results cached for an older version are not reused.
   * Rejects with `INVALID_PROFILE` and writes nothing when the stored value cannot be read, so a damaged or newer value
   * is not overwritten by accident. Saves through one store run one after another; two browser tabs are not coordinated.
   */
  save(profile: Profile): Promise<Profile>;
  /**
   * Stores `profile` in place of whatever is stored, as an explicit import: unlike `save` it also replaces a stored value
   * that is damaged or from a newer schema version. The profile keeps its `profileVersion`, except that it is raised to
   * one above the stored version when that is not lower, so the version never goes back and results cached for the
   * replaced profile are not reused. Into an empty store, or over a value that cannot be read (its version is unknown), the profile is stored as it is. Returns it as stored.
   */
  replace(profile: Profile): Promise<Profile>;
}

/** The id under which the profile is kept in the document store. */
export const PROFILE_DOCUMENT_ID = "profile";

function readStored(stored: unknown): Profile {
  const version = typeof stored === "object" && stored !== null ? (stored as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (typeof version === "number" && version > PROFILE_SCHEMA_VERSION) {
    throw new JobRadarError(
      "INVALID_PROFILE",
      `The stored profile was written by a newer version of job-radar (schema version ${version}; this one reads up to ${PROFILE_SCHEMA_VERSION}): update the app. The stored profile was left untouched.`,
    );
  }
  try {
    return parseProfile(stored);
  } catch (error) {
    if (error instanceof JobRadarError) {
      throw new JobRadarError("INVALID_PROFILE", `The stored profile cannot be read and was left untouched. ${error.message}`, { cause: error });
    }
    throw error;
  }
}

/** The profile store on a document store; the profile is one document under `PROFILE_DOCUMENT_ID`. */
export function profileStoreOn(documents: DocumentStore): ProfileStore {
  const load = async (): Promise<Profile | undefined> => {
    const stored = await documents.get(PROFILE_DOCUMENT_ID);
    return stored === undefined ? undefined : readStored(stored);
  };
  const saveOne = async (profile: Profile): Promise<Profile> => {
    const stored = await load();
    const profileVersion = Math.max(stored?.profileVersion ?? 0, profile.profileVersion) + 1;
    const saved = parseProfile({ ...structuredClone(profile), profileVersion });
    await documents.put(PROFILE_DOCUMENT_ID, saved);
    return saved;
  };
  const replaceOne = async (profile: Profile): Promise<Profile> => {
    let stored: Profile | undefined;
    try {
      stored = await load();
    } catch (error) {
      // A damaged or newer stored profile is what an import replaces; any other failure (the store itself) is not.
      if (!(error instanceof JobRadarError) || error.code !== "INVALID_PROFILE") throw error;
    }
    const profileVersion = stored === undefined ? profile.profileVersion : Math.max(profile.profileVersion, stored.profileVersion + 1);
    const replaced = parseProfile({ ...structuredClone(profile), profileVersion });
    await documents.put(PROFILE_DOCUMENT_ID, replaced);
    return replaced;
  };
  // Saves of this store run one after another, so two overlapping saves never write the same version.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (write: () => Promise<Profile>): Promise<Profile> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    load,
    save: (profile) => enqueue(() => saveOne(profile)),
    replace: (profile) => enqueue(() => replaceOne(profile)),
  };
}
