import { changeVariant, CURRENCY_PATTERN, LANGUAGE_CODE_PATTERN, MAX_HOURS_PER_WEEK, MIN_HOURS_PER_WEEK, parseProfile, PROFILE_SCHEMA_VERSION, type Profile } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { emptyVariantForm, formOfVariant, profileWithoutVariant, referencableFacts, variantFromForm, type VariantForm } from "../src/variant-form.js";

const profile = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "variant-tests",
    profileVersion: 2,
    master: {
      positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-typescript", name: "TypeScript", years: 8 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-mail", kind: "email", value: "pat@example.invalid" }],
    },
    variants: [
      {
        id: "management",
        label: "Management",
        targetRole: "Head of Platform",
        rolePresets: ["backend"],
        skillWeights: [{ skill: "Leadership", weight: 5 }],
        conditions: { regions: ["europe"], workModels: ["remote"], minimumSalary: { amount: 90000, currency: "EUR", period: "year" }, hours: { partTime: true, hoursPerWeek: 32 }, employmentTypes: ["full-time"], languagesOfWork: ["en", "de"] },
        seniority: ["lead"],
        factIds: ["pos-lead"],
      },
    ],
  });

const filled = (changes: Partial<VariantForm> = {}): VariantForm => ({ ...emptyVariantForm(), label: "Applied AI", targetRole: "AI Engineer", ...changes });

describe("variantFromForm", () => {
  it("builds a variant from a filled form and leaves out what asks for nothing", () => {
    const built = variantFromForm(filled({ skillWeights: [{ skill: " Python ", weight: 4 }] }), new Set());
    expect(built).toEqual({
      variant: { id: "applied-ai", label: "Applied AI", targetRole: "AI Engineer", rolePresets: [], skillWeights: [{ skill: "Python", weight: 4 }], conditions: {}, factIds: [] },
    });
  });

  it("gives a new variant an id that is free", () => {
    const built = variantFromForm(filled(), new Set(["applied-ai", "applied-ai-2"]));
    expect(built).toMatchObject({ variant: { id: "applied-ai-3" } });
    expect(variantFromForm(filled({ label: "!!!" }), new Set())).toMatchObject({ variant: { id: "variant" } });
  });

  it("keeps the id of an existing variant when it is edited", () => {
    const [existing] = profile().variants;
    expect(variantFromForm({ ...formOfVariant(existing!), label: "Head of Platform" }, new Set(["management"]))).toMatchObject({ variant: { id: "management", label: "Head of Platform" } });
  });

  it("round-trips an existing variant through its form unchanged", () => {
    const [existing] = profile().variants;
    expect(variantFromForm(formOfVariant(existing!), new Set(["management"]))).toEqual({ variant: existing });
  });

  it("stores a seniority wish and drops it when every level is cleared", () => {
    const [existing] = profile().variants;
    const set = variantFromForm({ ...formOfVariant(existing!), seniority: ["senior", "lead"] }, new Set());
    expect(set).toMatchObject({ variant: { seniority: ["senior", "lead"] } });
    const cleared = variantFromForm({ ...formOfVariant(existing!), seniority: [] }, new Set());
    expect("variant" in cleared && cleared.variant).not.toHaveProperty("seniority");
  });

  it.each([
    ["a negative salary floor", { salaryAmount: "-5" }, { field: "salaryAmount", code: "salary-negative" }],
    ["a salary that is no number", { salaryAmount: "lots" }, { field: "salaryAmount", code: "salary-not-a-number" }],
    ["a currency that is no code", { salaryAmount: "50000", salaryCurrency: "euros" }, { field: "salaryCurrency", code: "currency" }],
    ["hours above the week", { hoursPerWeek: "200" }, { field: "hoursPerWeek", code: "hours-range" }],
    ["hours of zero", { hoursPerWeek: "0" }, { field: "hoursPerWeek", code: "hours-range" }],
    ["a language that is no code", { languagesOfWork: "en, english" }, { field: "languagesOfWork", code: "language-code", detail: "english" }],
    ["an empty name", { label: "  " }, { field: "label", code: "empty" }],
    ["an empty target role", { targetRole: "" }, { field: "targetRole", code: "empty" }],
    ["a skill listed twice", { skillWeights: [{ skill: "Go", weight: 3 }, { skill: "go", weight: 2 }] }, { field: "skillWeights", code: "skill-twice", detail: "go" }],
  ] as const)("refuses %s and names the problem", (_name, changes, problem) => {
    expect(variantFromForm(filled(changes as Partial<VariantForm>), new Set())).toEqual({ problems: [problem] });
  });

  it("reports a skill row with a weight but no name instead of dropping it", () => {
    const built = variantFromForm(filled({ skillWeights: [{ skill: "Go", weight: 3 }, { skill: "  ", weight: 4 }] }), new Set());
    expect(built).toEqual({ problems: [{ field: "skillWeights", code: "skill-name" }] });
  });

  it("takes its limits from core, so that the form and the profile parser agree", () => {
    const at = (changes: Partial<VariantForm>) => variantFromForm(filled(changes), new Set());
    expect(at({ hoursPerWeek: String(MIN_HOURS_PER_WEEK) })).toHaveProperty("variant");
    expect(at({ hoursPerWeek: String(MAX_HOURS_PER_WEEK) })).toHaveProperty("variant");
    expect(at({ hoursPerWeek: String(MAX_HOURS_PER_WEEK + 1) })).toHaveProperty("problems");
    expect(at({ hoursPerWeek: String(MIN_HOURS_PER_WEEK - 1) })).toHaveProperty("problems");
    // Whatever the form accepts, the parser accepts too.
    const built = at({ salaryAmount: "1", salaryCurrency: "usd", languagesOfWork: "de", hoursPerWeek: String(MAX_HOURS_PER_WEEK) });
    if (!("variant" in built)) throw new Error("expected a variant");
    expect(() => changeVariant(profile(), built.variant)).not.toThrow();
    expect(CURRENCY_PATTERN.test("USD")).toBe(true);
    expect(CURRENCY_PATTERN.test("usd")).toBe(false);
    expect(LANGUAGE_CODE_PATTERN.test("de")).toBe(true);
    expect(LANGUAGE_CODE_PATTERN.test("deutsch")).toBe(false);
  });

  it("accepts a salary floor of zero, an upper case currency typed in lower case, and drops a repeated language", () => {
    const built = variantFromForm(filled({ salaryAmount: "0", salaryCurrency: "chf", languagesOfWork: "en en, de" }), new Set());
    expect(built).toMatchObject({ variant: { conditions: { minimumSalary: { amount: 0, currency: "CHF", period: "year" }, languagesOfWork: ["en", "de"] } } });
  });
});

describe("changing variants never changes facts", () => {
  it("leaves the facts equal when a variant is added, edited and deleted, and raises the version each time", () => {
    const before = profile();
    const built = variantFromForm(filled({ factIds: ["skill-typescript"], seniority: ["senior"] }), new Set(before.variants.map(({ id }) => id)));
    if (!("variant" in built)) throw new Error("expected a variant");
    const added = changeVariant(before, built.variant);
    const edited = changeVariant(added, { ...built.variant, targetRole: "Staff AI Engineer" });
    const removed = profileWithoutVariant(edited, built.variant.id);

    for (const step of [added, edited, removed]) expect(step.master).toEqual(before.master);
    expect([added, edited, removed].map(({ profileVersion }) => profileVersion)).toEqual([3, 4, 5]);
    expect(removed.variants.map(({ id }) => id)).toEqual(["management"]);
  });

  it("lists the facts a variant can refer to, with a label each", () => {
    // The contact fact stays out: a variant refers to career facts only.
    expect(referencableFacts(profile().master)).toEqual([
      { list: "positions", id: "pos-lead", label: "Lead, Beispiel Software GmbH" },
      { list: "skills", id: "skill-typescript", label: "TypeScript" },
    ]);
  });
});
