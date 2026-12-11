import { defaultAiTaskSettings, parseProfile, PROFILE_SCHEMA_VERSION, type AiProviderId, type AiTaskSettings, type Profile, type ProfileMaster } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { confirmedMaster, cvExtractionPlan, cvFileProblem, cvPdfAllowed, MAX_CV_PDF_BYTES, profileFromReview, profileWithAddedFacts, readCvPdf } from "../src/profile-import.js";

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

describe("profileWithAddedFacts", () => {
  const added: ProfileMaster = { ...MASTER, positions: [], contact: [], skills: [{ id: "skill-go", uncertain: true, name: "Go" }] };

  it("appends the confirmed facts, raises the version and leaves facts, variants and id as they are", () => {
    const before = stored();
    const after = profileWithAddedFacts(before, added);
    expect(after.master.skills).toEqual([...before.master.skills, { id: "skill-go", name: "Go" }]);
    expect(after.profileVersion).toBe(before.profileVersion + 1);
    expect(after.profileId).toBe(before.profileId);
    expect(after.variants).toEqual(before.variants);
    expect(before.master.skills).toHaveLength(2);
  });

  it("rejects an id that the profile uses already", () => {
    expect(() => profileWithAddedFacts(stored(), { ...added, skills: [{ id: "skill-rust", name: "Other" }] })).toThrowError(/skill-rust|id/);
  });
});

describe("cvPdfAllowed", () => {
  it("is true for providers that read PDFs, false for the others and when the task cannot run", () => {
    expect(cvPdfAllowed({ ready: true, provider: "anthropic", model: "m" })).toBe(true);
    expect(cvPdfAllowed({ ready: true, provider: "gemini", model: "m" })).toBe(true);
    expect(cvPdfAllowed({ ready: true, provider: "ollama", model: "m" })).toBe(false);
    expect(cvPdfAllowed({ ready: false, reason: "off" })).toBe(false);
  });
});

describe("cvFileProblem and readCvPdf", () => {
  const bytes = new TextEncoder().encode("%PDF-1.4\ninvented\n%%EOF");

  it("accepts a PDF by type, or by name when the browser gives no type", () => {
    expect(cvFileProblem({ name: "a.pdf", type: "application/pdf", size: 10 })).toBeUndefined();
    expect(cvFileProblem({ name: "a.PDF", type: "", size: 10 })).toBeUndefined();
    expect(cvFileProblem({ name: "a.pdf", type: "application/x-pdf", size: 10 })).toBeUndefined();
    expect(cvFileProblem({ name: "a.pdf", type: "application/octet-stream", size: 10 })).toBeUndefined();
    expect(cvFileProblem({ name: "a.png", type: "application/octet-stream", size: 10 })).toBe("not-pdf");
  });

  it("names the problem of another type, an empty file and a large one", () => {
    expect(cvFileProblem({ name: "a.txt", type: "text/plain", size: 10 })).toBe("not-pdf");
    expect(cvFileProblem({ name: "a.pdf", type: "application/pdf", size: 0 })).toBe("empty");
    expect(cvFileProblem({ name: "a.pdf", type: "application/pdf", size: MAX_CV_PDF_BYTES + 1 })).toBe("too-large");
  });

  it("returns the document as base64 for a PDF and rejects bytes that do not start like one", async () => {
    const read = await readCvPdf(new File([bytes], "a.pdf", { type: "application/pdf" }));
    expect("document" in read && atob(read.document.base64)).toBe("%PDF-1.4\ninvented\n%%EOF");
    await expect(readCvPdf(new File(["plain text"], "a.pdf", { type: "application/pdf" }))).resolves.toEqual({ problem: "not-pdf" });
  });
});
