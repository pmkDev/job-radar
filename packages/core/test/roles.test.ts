import { describe, expect, it } from "vitest";
import { matchesRole, matchingRoles, parseRolePresets, ROLE_PRESETS, searchTermsOf, type RolePreset } from "@job-radar/core";

describe("generic role presets", () => {
  it("ships presets for the common tech roles and nothing else", () => {
    expect(ROLE_PRESETS.map(({ id }) => id)).toEqual([
      "backend",
      "frontend",
      "fullstack",
      "data",
      "ml-ai",
      "platform-devops",
      "engineering-management",
      "product",
      "design",
    ]);
  });

  it("gives every preset a label, patterns that compile and search terms", () => {
    for (const preset of ROLE_PRESETS) {
      expect(preset.label).not.toBe("");
      expect(preset.searchTerms.length).toBeGreaterThan(0);
      expect(() => parseRolePresets([preset])).not.toThrow();
    }
  });

  it.each([
    ["Senior Backend Engineer (m/w/d)", "backend"],
    ["Back-End Developer", "backend"],
    ["Java-Entwickler (w/m/d)", "backend"],
    ["Python Developer", "backend"],
    ["Senior .NET Developer", "backend"],
    [".NET-Entwickler (m/w/d)", "backend"],
    ["Frontend Engineer", "frontend"],
    ["Front-End-Entwickler/in", "frontend"],
    ["React Developer (f/m/x)", "frontend"],
    ["Full-Stack Developer", "fullstack"],
    ["Software Engineer", "fullstack"],
    ["Softwareentwicklerin (m/w/d)", "fullstack"],
    ["Data Engineer", "data"],
    ["Senior Data Scientist (all genders)", "data"],
    ["Analytics Engineer", "data"],
    ["Dateningenieur (m/w/d)", "data"],
    ["Machine Learning Engineer", "ml-ai"],
    ["ML Engineer", "ml-ai"],
    ["AI Researcher", "ml-ai"],
    ["KI-Entwickler (m/w/d)", "ml-ai"],
    ["Entwickler Künstliche Intelligenz", "ml-ai"],
    ["Entwickler Kuenstliche Intelligenz", "ml-ai"],
    ["DevOps Engineer", "platform-devops"],
    ["Site Reliability Engineer", "platform-devops"],
    ["SRE", "platform-devops"],
    ["Platform Engineer", "platform-devops"],
    ["Cloud-Architekt (m/w/d)", "platform-devops"],
    ["Engineering Manager", "engineering-management"],
    ["Head of Engineering", "engineering-management"],
    ["Director, Engineering", "engineering-management"],
    ["VP of Engineering", "engineering-management"],
    ["Leiter Softwareentwicklung (m/w/d)", "engineering-management"],
    ["Teamleiterin Entwicklung", "engineering-management"],
    ["Product Manager", "product"],
    ["Senior Produktmanager (m/w/d)", "product"],
    ["Product Owner", "product"],
    ["Head of Product", "product"],
    ["UX Designer", "design"],
    ["Product Designer (m/w/d)", "design"],
    ["UI/UX Designer", "design"],
    ["Leiter Produktdesign", "design"],
  ])("recognizes %s as %s", (title, role) => {
    expect(matchingRoles(title)).toContain(role);
    expect(matchesRole(title)).toBe(true);
  });

  it.each([
    "Account Executive",
    "Sales Manager (m/w/d)",
    "Marketing Manager",
    "Product Marketing Manager",
    "Platform Sales Manager",
    "Recruiter",
    "Office Manager",
    "Customer Success Manager",
    "Buchhalter (m/w/d)",
    "Data Entry Clerk",
    "Interior Designer",
    "Pflegefachkraft",
    "Kubernetes Sales Specialist",
    "UX Recruiter",
    "Machine Learning Account Executive",
  ])("does not recognize %s", (title) => {
    expect(matchingRoles(title)).toEqual([]);
    expect(matchesRole(title)).toBe(false);
  });

  it("does not take the start of a longer word for a role", () => {
    expect(matchingRoles("Software Engineering Manager")).toEqual(["engineering-management"]);
    expect(matchingRoles("Leiter Softwareentwicklung (m/w/d)")).toEqual(["engineering-management"]);
    expect(matchingRoles("Developer Relations Lead")).toEqual([]);
  });

  it("lists the search terms of the presets once", () => {
    const terms = searchTermsOf(ROLE_PRESETS);
    expect(terms).toContain("Backend Engineer");
    expect(terms).toContain("Engineering Manager");
    expect(new Set(terms).size).toBe(terms.length);
  });
});

describe("custom role presets", () => {
  const writing: RolePreset = { id: "technical-writing", label: "Technical writing", titlePatterns: ["technical writer", "dokumentation"], searchTerms: ["Technical Writer"] };

  it("matches against the presets given", () => {
    expect(matchesRole("Technical Writer (m/w/d)", [writing])).toBe(true);
    expect(matchesRole("Backend Engineer", [writing])).toBe(false);
    expect(matchingRoles("Technical Writer", [writing, ...ROLE_PRESETS])).toEqual(["technical-writing"]);
  });

  it("lets exclusions veto a match", () => {
    const preset: RolePreset = { id: "cloud", label: "Cloud", titlePatterns: ["cloud"], excludePatterns: ["sales", "marketing"], searchTerms: [] };
    expect(matchesRole("Cloud Engineer", [preset])).toBe(true);
    expect(matchesRole("Cloud Sales Lead", [preset])).toBe(false);
  });

  it("parses presets from untrusted JSON", () => {
    const parsed = parseRolePresets([{ id: "technical-writing", label: "Technical writing", titlePatterns: ["technical writer"], searchTerms: ["Technical Writer"] }]);
    expect(parsed).toEqual([{ id: "technical-writing", label: "Technical writing", titlePatterns: ["technical writer"], searchTerms: ["Technical Writer"] }]);
  });

  it("accepts a preset without search terms", () => {
    expect(parseRolePresets([{ id: "x", label: "X", titlePatterns: ["x"] }])).toEqual([{ id: "x", label: "X", titlePatterns: ["x"], searchTerms: [] }]);
  });

  it.each([
    ["not a list", { id: "x" }],
    ["an entry that is no object", [3]],
    ["a bad id", [{ id: "Not Valid", label: "X", titlePatterns: ["x"] }]],
    ["a missing label", [{ id: "x", titlePatterns: ["x"] }]],
    ["no patterns", [{ id: "x", label: "X", titlePatterns: [] }]],
    ["patterns that are no strings", [{ id: "x", label: "X", titlePatterns: [1] }]],
    ["a pattern that is no regular expression", [{ id: "x", label: "X", titlePatterns: ["(unclosed"] }]],
    ["an exclusion that is no regular expression", [{ id: "x", label: "X", titlePatterns: ["x"], excludePatterns: ["[a"] }]],
    ["search terms that are no strings", [{ id: "x", label: "X", titlePatterns: ["x"], searchTerms: [1] }]],
    ["an unknown field", [{ id: "x", label: "X", titlePatterns: ["x"], extra: true }]],
    ["a repeated id", [{ id: "x", label: "X", titlePatterns: ["x"] }, { id: "x", label: "Y", titlePatterns: ["y"] }]],
  ])("rejects %s", (_label, input) => {
    expect(() => parseRolePresets(input)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});
