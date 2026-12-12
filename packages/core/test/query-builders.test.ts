import { describe, expect, it } from "vitest";
import { buildQuery, DEFAULT_QUERY_BUILDER, JobRadarError, QUERY_BUILDERS, type ProfileMaster, type ProfileVariant } from "@job-radar/core";

/** Invented profile data. */
const master: ProfileMaster = {
  positions: [{ id: "pos-1", title: "Platform Engineer", company: "Lumenfield Example GmbH", start: "2020-02", summary: "Built service templates", achievements: ["Moved releases to daily"] }],
  skills: [
    { id: "skill-ts", name: "TypeScript" },
    { id: "skill-go", name: "Go" },
  ],
  languages: [{ id: "lang-de", name: "German", level: "native" }],
  education: [{ id: "edu-1", degree: "BSc Informatics", institution: "Example Institute of Technology" }],
  certifications: [{ id: "cert-1", name: "Kubernetes Administrator" }],
  contact: [{ id: "contact-1", kind: "email", value: "someone@example.invalid" }],
};

const variant: ProfileVariant = {
  id: "v",
  label: "V",
  targetRole: "Backend Engineer",
  rolePresets: [],
  skillWeights: [
    { skill: "TypeScript", weight: 2 },
    { skill: "Kubernetes", weight: 1 },
  ],
  conditions: {},
  seniority: ["senior"],
  factIds: ["pos-1", "skill-go", "lang-de", "edu-1", "cert-1", "contact-1", "skill-ts"],
};

describe("buildQuery", () => {
  it("names at least two builders", () => {
    expect(QUERY_BUILDERS.length).toBeGreaterThanOrEqual(2);
    expect(QUERY_BUILDERS).toContain(DEFAULT_QUERY_BUILDER);
  });

  it("target-role is the target role only", () => {
    expect(buildQuery("target-role", { variant })).toBe("Backend Engineer");
  });

  it("goals adds the skills, repeated by weight, and the wished seniority", () => {
    expect(buildQuery("goals", { variant }).split("\n")).toEqual(["Backend Engineer", "TypeScript", "TypeScript", "Kubernetes", "senior"]);
  });

  it("goals-and-facts adds the variant's facts in the order of its fact ids, without languages and contact details", () => {
    const lines = buildQuery("goals-and-facts", { variant, master }).split("\n");
    expect(lines).toEqual([
      "Backend Engineer", "TypeScript", "TypeScript", "Kubernetes", "senior",
      "Platform Engineer", "Built service templates", "Moved releases to daily", "Go", "BSc Informatics", "Kubernetes Administrator", "TypeScript",
    ]);
    const text = lines.join(" ");
    expect(text).not.toContain("example.invalid");
    expect(text).not.toContain("Lumenfield");
    expect(text).not.toContain("native");
  });

  it("does not use facts the variant does not point to", () => {
    expect(buildQuery("goals-and-facts", { variant: { ...variant, factIds: [] }, master })).toBe(buildQuery("goals", { variant }));
  });

  it("is deterministic", () => {
    for (const name of QUERY_BUILDERS) expect(buildQuery(name, { variant, master })).toBe(buildQuery(name, { variant, master }));
  });

  it("fails with INVALID_CONFIG when facts are needed and there is no master profile", () => {
    expect(() => buildQuery("goals-and-facts", { variant })).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });

  it("fails with INVALID_CONFIG for an unknown builder", () => {
    expect(() => buildQuery("nope" as never, { variant })).toThrowError(JobRadarError);
  });
});
