import { describe, expect, it } from "vitest";
import { addSkillFact, confirmSuggestedSkill, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, skillFactIdFor, type Profile } from "@job-radar/core";

/** An invented profile with one variant. */
const profile = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "confirm-skill-tests",
    profileVersion: 4,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-typescript", name: "TypeScript", years: 6 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-mail", kind: "email", value: "someone@example.invalid" }],
    },
    variants: [{ id: "lead", label: "Lead", targetRole: "Engineering Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-typescript"] }],
  });

describe("addSkillFact", () => {
  it("adds one skill fact with a stable id and changes nothing else", () => {
    const before = profile();
    const { profile: after, factId, added } = addSkillFact(before, "  Mentoring ");
    expect(added).toBe(true);
    expect(factId).toBe("skill-mentoring");
    expect(after.master.skills).toEqual([...before.master.skills, { id: "skill-mentoring", name: "Mentoring" }]);
    expect(after.master.positions).toEqual(before.master.positions);
    expect(after.variants).toEqual(before.variants);
    expect(after.profileVersion).toBe(before.profileVersion);
    expect(before.master.skills).toHaveLength(1);
  });

  it("does not add a skill the profile lists, however it is spelled", () => {
    const before = profile();
    for (const name of ["typescript", " TYPESCRIPT  "]) {
      const result = addSkillFact(before, name);
      expect(result).toMatchObject({ added: false, factId: "skill-typescript" });
      expect(result.profile).toBe(before);
    }
  });

  it("gives the same id for the same name and a free one when the id is taken", () => {
    expect(skillFactIdFor("Node.js", new Set())).toBe("skill-node-js");
    expect(skillFactIdFor("C++", new Set())).toBe("skill-c-plus-plus");
    expect(skillFactIdFor("C#", new Set())).toBe("skill-c-sharp");
    expect(skillFactIdFor("Führung", new Set())).toBe("skill-fuhrung");
    expect(skillFactIdFor("Mentoring", new Set(["skill-mentoring"]))).toBe("skill-mentoring-2");
    expect(skillFactIdFor("???", new Set())).toBe("skill");
    const taken = profile();
    taken.master.certifications.push({ id: "skill-mentoring", name: "Mentoring workshop" });
    expect(addSkillFact(taken, "Mentoring").factId).toBe("skill-mentoring-2");
  });

  it.each(["", "   ", "x".repeat(81)])("rejects the name %j", (name) => {
    expect(() => addSkillFact(profile(), name)).toThrowError(expect.objectContaining({ code: "INVALID_PROFILE" }));
  });
});

describe("confirmSuggestedSkill", () => {
  async function storeWithProfile() {
    const store = profileStoreOn(memoryDocumentStore());
    const saved = await store.save(profile());
    return { store, saved };
  }

  it("adds exactly one skill fact, raises the profile version once and persists the profile", async () => {
    const { store, saved } = await storeWithProfile();
    const result = await confirmSuggestedSkill(store, "Mentoring");
    expect(result).toMatchObject({ added: true, factId: "skill-mentoring" });
    expect(result.profile.profileVersion).toBe(saved.profileVersion + 1);
    const stored = await store.load();
    expect(stored).toEqual(result.profile);
    expect(stored?.master.skills.map(({ name }) => name)).toEqual(["TypeScript", "Mentoring"]);
  });

  it("leaves the variants and the other facts as they were", async () => {
    const { store, saved } = await storeWithProfile();
    await confirmSuggestedSkill(store, "Mentoring");
    const stored = await store.load();
    expect(stored?.variants).toEqual(saved.variants);
    expect(stored?.master.positions).toEqual(saved.master.positions);
    expect(stored?.master.contact).toEqual(saved.master.contact);
  });

  it("does not add a skill twice and does not raise the version for it", async () => {
    const { store } = await storeWithProfile();
    const first = await confirmSuggestedSkill(store, "Mentoring");
    const again = await confirmSuggestedSkill(store, "mentoring");
    expect(again).toMatchObject({ added: false, factId: "skill-mentoring" });
    expect(again.profile.profileVersion).toBe(first.profile.profileVersion);
    expect((await store.load())?.master.skills).toHaveLength(2);
  });

  it("keeps a change made elsewhere since the page loaded", async () => {
    const { store, saved } = await storeWithProfile();
    await store.save({ ...saved, master: { ...saved.master, skills: [...saved.master.skills, { id: "skill-rust", name: "Rust" }] } });
    await confirmSuggestedSkill(store, "Mentoring");
    expect((await store.load())?.master.skills.map(({ name }) => name)).toEqual(["TypeScript", "Rust", "Mentoring"]);
  });

  it("fails with INVALID_PROFILE when no profile is saved, and stores nothing", async () => {
    const store = profileStoreOn(memoryDocumentStore());
    await expect(confirmSuggestedSkill(store, "Mentoring")).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    expect(await store.load()).toBeUndefined();
  });

  it("fails with INVALID_PROFILE for an empty name, and leaves the stored profile as it is", async () => {
    const { store, saved } = await storeWithProfile();
    await expect(confirmSuggestedSkill(store, "  ")).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    expect(await store.load()).toEqual(saved);
  });
});
