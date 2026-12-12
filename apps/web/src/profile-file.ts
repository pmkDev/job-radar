import { JobRadarError, parseProfile, PROFILE_SCHEMA_VERSION, type Profile } from "@job-radar/core";

/** The profile as JSON in the format of the local profile file of the CLI (`profile.local.json`): the profile itself, which the core's profile parser reads. */
export function exportProfileFile(profile: Profile): string {
  return `${JSON.stringify(profile, null, 2)}\n`;
}

/** A profile from parsed data; a profile of a newer schema version is refused with the reason, any other problem with the core's message. Throws `INVALID_PROFILE`. */
export function parseProfileData(data: unknown): Profile {
  const version = typeof data === "object" && data !== null ? (data as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (typeof version === "number" && version > PROFILE_SCHEMA_VERSION) {
    throw new JobRadarError(
      "INVALID_PROFILE",
      `The profile was written by a newer version of job-radar (schema version ${version}; this one reads up to ${PROFILE_SCHEMA_VERSION}): update the app`,
    );
  }
  return parseProfile(data);
}

/** The profile in the text of a profile file. Throws `INVALID_PROFILE` for text that is no JSON, damaged or from a newer schema version. */
export function parseProfileFile(text: string): Profile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new JobRadarError("INVALID_PROFILE", "The file is not valid JSON");
  }
  return parseProfileData(parsed);
}
