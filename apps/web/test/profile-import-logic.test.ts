import { defaultAiTaskSettings, parseProfile, PROFILE_SCHEMA_VERSION, type AiProviderId, type AiTaskSettings, type Profile, type ProfileMaster } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { confirmedMaster, cvExtractionPlan, profileFromReview } from "../src/profile-import.js";

const MASTER: ProfileMaster = {
  positions: [{ id: "pos-lead", uncertain: true, title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: [] }],
  skills: [{ id: "skill-typescript", name: "TypeScript", years: 8 }],
  languages: [],
  education: [],
  certifications: [],
  contact: [{ id: "contact-email", uncertain: true, kind: "email", value: "jordan.beispiel@example.com" }],
};

const stored = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "earlier-profile",
    profileVersion: 3,
    master: { ...MASTER, skills: [...MASTER.skills, { id: "skill-rust", name: "Rust" }], positions: [], contact: [] },
    variants: [{ id: "tech", label: "Tech", targetRole: "Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["skill-typescript", "skill-rust"] }],
  });

describe("confirmedMaster", () => {
  it("drops the uncertain marks and leaves the input as it is", () => {
    const confirmed = confirmedMaster(MASTER);
    expect(JSON.stringify(confirmed)).not.toContain("uncertain");
    expect(confirmed.positions[0]).toMatchObject({ id: "pos-lead", title: "Lead" });
    expect(MASTER.positions[0]?.uncertain).toBe(true);
  });
});

describe("profileFromReview", () => {
  it("makes a new profile with the given id and a first version when none is stored", () => {
    const { profile, droppedReferences } = profileFromReview(undefined, MASTER, "new-profile");
    expect(profile).toMatchObject({ profileId: "new-profile", profileVersion: 1, variants: [] });
    expect(droppedReferences).toBe(0);
  });

  it("keeps the stored id, version and variants, and drops references to facts the review does not have", () => {
    const { profile, droppedReferences } = profileFromReview(stored(), MASTER, "ignored-id");
    expect(profile.profileId).toBe("earlier-profile");
    expect(profile.variants.map(({ factIds }) => factIds)).toEqual([["skill-typescript"]]);
    expect(droppedReferences).toBe(1);
  });

  it("rejects a fact the profile format does not accept, naming the field", () => {
    const broken: ProfileMaster = { ...MASTER, positions: [{ ...MASTER.positions[0]!, start: "March 2021" }] };
    expect(() => profileFromReview(undefined, broken, "new-profile")).toThrowError(/start/);
  });
});

describe("cvExtractionPlan", () => {
  const all: ReadonlySet<AiProviderId> = new Set(["anthropic", "gemini", "ollama", "browser"]);
  const withTask = (change: Partial<AiTaskSettings["cv-extraction"]>): AiTaskSettings => ({ ...defaultAiTaskSettings(), "cv-extraction": { ...defaultAiTaskSettings()["cv-extraction"], ...change } });

  it("is ready with the provider and model of the task", () => {
    expect(cvExtractionPlan(defaultAiTaskSettings(), all)).toEqual({ ready: true, provider: "anthropic", model: defaultAiTaskSettings()["cv-extraction"].model });
  });

  it("says why it cannot run", () => {
    expect(cvExtractionPlan(withTask({ enabled: false }), all)).toEqual({ ready: false, reason: "off" });
    expect(cvExtractionPlan(defaultAiTaskSettings(), new Set(["browser"]))).toEqual({ ready: false, reason: "not-set-up" });
    expect(cvExtractionPlan(withTask({ provider: "browser" }), all)).toEqual({ ready: false, reason: "missing-capability" });
  });
});
