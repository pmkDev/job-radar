import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { changeProfile, changeVariant, InvalidProfileError, MAX_PROFILE_VARIANTS, parseProfile, parseProfileText, type Profile, type ProfileVariant } from "@job-radar/core";

const examplePath = fileURLToPath(new URL("../../../profile.example.json", import.meta.url));
const exampleText = readFileSync(examplePath, "utf8");

function example(): Profile {
  return parseProfileText(exampleText);
}

type Path = readonly (string | number)[];

/** The example as plain JSON with each value at a path set (or removed, for `undefined`), for tests that break it on purpose. */
function broken(...edits: [path: Path, value: unknown][]): unknown {
  const root: unknown = JSON.parse(exampleText);
  for (const [path, value] of edits) {
    const parent = path.slice(0, -1).reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], root);
    const last = path[path.length - 1] as string | number;
    if (value === undefined) delete (parent as Record<string | number, unknown>)[last];
    else (parent as Record<string | number, unknown>)[last] = value;
  }
  return root;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

describe("the example profile", () => {
  it("parses with the profile parser and keeps its content", () => {
    const profile = example();
    expect(profile.profileVersion).toBe(1);
    expect(profile.variants.map(({ id }) => id)).toEqual(["engineering-management", "applied-ai"]);
    expect(profile.master.positions[2]).toMatchObject({ id: "pos-ml-prototype", uncertain: true });
  });

  it("round-trips through JSON unchanged", () => {
    const profile = example();
    expect(parseProfile(JSON.parse(JSON.stringify(profile)))).toEqual(profile);
  });

  it("has a variant with a seniority wish and one without", () => {
    const [first, second] = example().variants;
    expect(first?.seniority).toEqual(["lead", "principal"]);
    expect(second).not.toHaveProperty("seniority");
  });

  it("expresses minimum salary with currency and period, hours, employment types and languages of work", () => {
    const [management, ai] = example().variants;
    expect(management?.conditions.minimumSalary).toEqual({ amount: 90000, currency: "EUR", period: "year" });
    expect(management?.conditions.languagesOfWork).toEqual(["en", "de"]);
    expect(ai?.conditions.hours).toEqual({ partTime: true, hoursPerWeek: 30 });
    expect(ai?.conditions.employmentTypes).toEqual(["contract", "part-time"]);
  });
});

describe("parseProfile rejects invalid input with INVALID_PROFILE and names the problem", () => {
  function rejection(input: unknown, detail: string): void {
    expect(() => parseProfile(input)).toThrow(expect.objectContaining({ code: "INVALID_PROFILE", message: expect.stringContaining(detail) }));
  }

  it.each<[string, unknown, string]>([
    ["a list", [], "the profile: must be an object"],
    ["a string", "profile", "the profile: must be an object"],
    ["a wrong schema version", broken([["schemaVersion"], 2]), '"schemaVersion" must be 1, got 2'],
    ["a missing profile id", broken([["profileId"], undefined]), '"profileId" must be lower case'],
    ["a profile version of text", broken([["profileVersion"], "1"]), '"profileVersion" must be a whole number at least 1'],
    ["a profile version of 0", broken([["profileVersion"], 0]), '"profileVersion"'],
    ["a missing master", broken([["master"], undefined]), "master: must be an object"],
    ["a missing fact list", broken([["master", "skills"], undefined]), '"skills" must be a list'],
    ["an unknown master field", broken([["master", "hobbies"], []]), 'unknown field "hobbies"'],
    ["a missing fact id", broken([["master", "skills", 0, "id"], undefined]), "master.skills[0]: "],
    ["a fact of the wrong type", broken([["master", "skills", 1, "name"], 7]), 'master.skills[1]: "name" must be a non-empty text'],
    ["a bad month", broken([["master", "positions", 0, "start"], "March 2021"]), 'master.positions[0]: "start" must be a month as YYYY-MM'],
    ["a bad language level", broken([["master", "languages", 0, "level"], "fluent"]), "A1 to C2 or native"],
    ["an unknown contact kind", broken([["master", "contact", 0, "kind"], "fax"]), "one of name, email"],
    ["a flag of the wrong type", broken([["master", "skills", 0, "uncertain"], "yes"]), '"uncertain" must be true or false'],
    ["a missing variant list", broken([["variants"], undefined]), '"variants" must be a list'],
    ["a variant without a target role", broken([["variants", 0, "targetRole"], undefined]), 'variants[0]: "targetRole"'],
    ["a salary without a period", broken([["variants", 0, "conditions", "minimumSalary", "period"], undefined]), "variants[0].conditions.minimumSalary"],
    ["a salary currency in lower case", broken([["variants", 0, "conditions", "minimumSalary", "currency"], "eur"]), "three letter currency code"],
    ["a work model that is unknown", broken([["variants", 0, "conditions", "workModels"], ["unknown"]]), '"workModels" must hold only remote, hybrid, on-site'],
    ["a skill weight out of range", broken([["variants", 0, "skillWeights", 0, "weight"], 9]), "between 1 and 5"],
    ["an unknown condition", broken([["variants", 0, "conditions", "visa"], true]), 'unknown field "visa"'],
    ["a duplicate fact id", broken([["master", "skills", 1, "id"], "skill-typescript"]), 'the fact id "skill-typescript" is used twice'],
    ["a duplicate fact id across lists", broken([["master", "languages", 0, "id"], "skill-nodejs"]), "is used twice"],
    ["a duplicate variant id", broken([["variants", 1, "id"], "engineering-management"]), 'the variant id "engineering-management" is used twice'],
    ["a variant that refers to a missing fact", broken([["variants", 0, "factIds", 6], "skill-cobol"]), 'variants[0]: "factIds" refers to the fact "skill-cobol"'],
    ["a variant that carries facts", broken([["variants", 0, "skills"], [{ id: "skill-x", name: "X" }]]), '"skills" is a fact; a variant holds goals only'],
    ["a seniority level that is unknown", broken([["variants", 1, "seniority"], ["director"]]), 'variants[1]: "seniority" must hold only junior'],
    ["a seniority wish as text", broken([["variants", 1, "seniority"], "senior"]), 'variants[1]: "seniority" must be a list'],
    ["a seniority level listed twice", broken([["variants", 1, "seniority"], ["senior", "senior"]]), "lists a value twice"],
    ["an empty seniority wish", broken([["variants", 1, "seniority"], []]), "at least one level"],
    ["a position that ends before it starts", broken([["master", "positions", 1, "end"], "2015-12"]), '"end" must not be before "start"'],
    ["a skill weighted twice", broken([["variants", 0, "skillWeights", 1, "skill"], "team leadership"]), "lists a skill twice"],
    ["a seniority wish as an object", broken([["variants", 1, "seniority"], { min: "senior" }]), 'variants[1]: "seniority" must be a list'],
  ])("%s", (_case, input, detail) => {
    rejection(input, detail);
  });

  it("accepts a variant without a seniority wish", () => {
    expect(parseProfile(broken([["variants", 0, "seniority"], undefined])).variants[0]).not.toHaveProperty("seniority");
  });

  it("rejects text that is no JSON", () => {
    expect(() => parseProfileText("{ nope")).toThrow(expect.objectContaining({ code: "INVALID_PROFILE", message: expect.stringContaining("not valid JSON") }));
  });
});

describe("changeProfile and changeVariant", () => {
  it("raises the version and leaves the input untouched", () => {
    const profile = deepFreeze(example());
    const [first] = profile.variants;
    const changed = changeVariant(profile, { ...(first as ProfileVariant), targetRole: "Head of Engineering" });

    expect(changed.profileVersion).toBe(profile.profileVersion + 1);
    expect(changed.variants[0]?.targetRole).toBe("Head of Engineering");
    expect(profile.variants[0]?.targetRole).toBe("Engineering Manager, developer tooling");
    expect(profile.profileVersion).toBe(1);
  });

  it("leaves the facts equal when a variant changes", () => {
    const profile = example();
    const [, second] = profile.variants;
    const changed = changeVariant(profile, { ...(second as ProfileVariant), label: "AI engineering", factIds: ["skill-typescript"] });
    expect(changed.master).toEqual(profile.master);
  });

  it("limits changes to MAX_PROFILE_VARIANTS variants but still reads and shrinks a profile that holds more", () => {
    const profile = example();
    const extra = (id: string): ProfileVariant => ({ id, label: id, targetRole: "Role", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });
    const full = changeProfile(profile, { variants: Array.from({ length: MAX_PROFILE_VARIANTS }, (_, at) => extra(`variant-${at}`)) });
    expect(full.variants).toHaveLength(MAX_PROFILE_VARIANTS);

    expect(() => changeVariant(full, extra("one-too-many"))).toThrow(expect.objectContaining({ code: "INVALID_PROFILE", message: expect.stringContaining(`at most ${MAX_PROFILE_VARIANTS}`) }));
    // A change to a variant that exists is not an addition.
    expect(changeVariant(full, { ...extra("variant-0"), label: "Renamed" }).variants).toHaveLength(MAX_PROFILE_VARIANTS);

    // A file from before the limit loads; its variants can be edited and deleted, not added to.
    const over = parseProfile({ ...full, variants: [...full.variants, extra("one-too-many")] });
    expect(over.variants).toHaveLength(MAX_PROFILE_VARIANTS + 1);
    expect(changeProfile(over, { variants: over.variants.slice(1) }).variants).toHaveLength(MAX_PROFILE_VARIANTS);
    expect(() => changeVariant(over, extra("another"))).toThrow(expect.objectContaining({ code: "INVALID_PROFILE" }));
  });

  it("adds a variant with a new id at the end", () => {
    const profile = example();
    const added = changeVariant(profile, { id: "platform", label: "Platform", targetRole: "Platform Engineer", rolePresets: ["platform-devops"], skillWeights: [], conditions: {}, factIds: [] });
    expect(added.variants.map(({ id }) => id)).toEqual(["engineering-management", "applied-ai", "platform"]);
    expect(added.profileVersion).toBe(2);
  });

  it("raises the version again on every further change", () => {
    const profile = example();
    const once = changeProfile(profile, { master: profile.master });
    expect(changeProfile(once, { variants: once.variants }).profileVersion).toBe(3);
  });

  it("does not let the result share data with the input", () => {
    const profile = example();
    const changed = changeProfile(profile, { master: profile.master });
    changed.master.skills[0]!.name = "Changed";
    expect(profile.master.skills[0]?.name).toBe("TypeScript");
  });

  it("rejects a master change that removes a fact a variant uses", () => {
    const profile = example();
    const master = { ...profile.master, skills: profile.master.skills.filter(({ id }) => id !== "skill-typescript") };
    expect(() => changeProfile(profile, { master })).toThrow(expect.objectContaining({ code: "INVALID_PROFILE", message: expect.stringContaining('"skill-typescript"') }));
  });

  it("rejects a variant that refers to a missing fact", () => {
    const profile = example();
    const variant = { ...(profile.variants[0] as ProfileVariant), factIds: ["nope"] };
    expect(() => changeVariant(profile, variant)).toThrow(expect.objectContaining({ code: "INVALID_PROFILE" }));
  });
});

describe("INVALID_PROFILE errors carry the problem in structured form", () => {
  const problemOf = (input: unknown) => {
    try {
      parseProfile(input);
    } catch (error) {
      if (error instanceof InvalidProfileError) return error.problem;
      throw error;
    }
    throw new Error("The profile was accepted");
  };

  it.each<[string, unknown, object]>([
    ["a bad month", broken([["master", "positions", 0, "start"], "March 2021"]), { where: "master.positions[0]", field: "start", rule: "month" }],
    ["an empty text", broken([["master", "skills", 1, "name"], " "]), { where: "master.skills[1]", field: "name", rule: "text" }],
    ["a bad language level", broken([["master", "languages", 0, "level"], "fluent"]), { where: "master.languages[0]", field: "level", rule: "level" }],
    ["a number out of range", broken([["master", "skills", 0, "years"], 99]), { where: "master.skills[0]", field: "years", rule: "number", min: 0, max: 80, integer: false }],
    ["an unknown contact kind", broken([["master", "contact", 0, "kind"], "fax"]), { where: "master.contact[0]", field: "kind", rule: "choice" }],
    ["a position that ends before it starts", broken([["master", "positions", 1, "end"], "2015-12"]), { where: "master.positions[1]", field: "end", rule: "end-before-start" }],
    ["a duplicate fact id", broken([["master", "skills", 1, "id"], "skill-typescript"]), { where: "master.skills[1]", field: "id", rule: "fact-id-twice" }],
  ])("%s", (_name, input, expected) => {
    expect(problemOf(input)).toMatchObject(expected);
  });

  it("is still a JobRadarError with the English message, and names no value", () => {
    const secret = "Zielwert-nicht-im-Problem";
    const input = broken([["master", "positions", 0, "start"], secret]);
    expect(() => parseProfile(input)).toThrow(expect.objectContaining({ code: "INVALID_PROFILE", name: "JobRadarError" }));
    expect(JSON.stringify(problemOf(input))).not.toContain(secret);
  });
});
