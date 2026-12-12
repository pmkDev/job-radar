import { changeProfile, CURRENCY_PATTERN, EMPLOYMENT_TYPES, LANGUAGE_CODE_PATTERN, MAX_HOURS_PER_WEEK, MIN_HOURS_PER_WEEK, variantIdFor, type EmploymentType, type HardConditions, type Profile, type ProfileMaster, type ProfileVariant, type SalaryPeriod, type SeniorityLevel } from "@job-radar/core";
import { FACT_LISTS, type FactList } from "./profile-import.js";

/** A role variant while the user edits it: every number and list is as typed or ticked, and nothing is checked yet. */
export interface VariantForm {
  /** The id of the variant being edited; none for a new variant. */
  id?: string;
  label: string;
  targetRole: string;
  rolePresets: string[];
  skillWeights: { skill: string; weight: number }[];
  regions: string[];
  workModels: string[];
  /** Empty: no salary floor. */
  salaryAmount: string;
  salaryCurrency: string;
  salaryPeriod: SalaryPeriod;
  partTime: boolean;
  /** Empty: no wish. */
  hoursPerWeek: string;
  employmentTypes: EmploymentType[];
  /** Language codes separated by commas or spaces. */
  languagesOfWork: string;
  /** Empty: no seniority wish. */
  seniority: SeniorityLevel[];
  factIds: string[];
}

export type VariantField = "label" | "targetRole" | "skillWeights" | "salaryAmount" | "salaryCurrency" | "hoursPerWeek" | "languagesOfWork";

/** Why a form cannot be saved yet; the page words each code in its language. `detail` names the offending value. */
export interface VariantProblem {
  field: VariantField;
  code: "empty" | "salary-negative" | "salary-not-a-number" | "currency" | "hours-range" | "language-code" | "skill-twice" | "skill-name";
  detail?: string;
}

const DEFAULT_CURRENCY = "EUR";
const DEFAULT_PERIOD: SalaryPeriod = "year";

/** The form of a variant that does not exist yet. */
export function emptyVariantForm(): VariantForm {
  return {
    label: "",
    targetRole: "",
    rolePresets: [],
    skillWeights: [],
    regions: [],
    workModels: [],
    salaryAmount: "",
    salaryCurrency: DEFAULT_CURRENCY,
    salaryPeriod: DEFAULT_PERIOD,
    partTime: false,
    hoursPerWeek: "",
    employmentTypes: [],
    languagesOfWork: "",
    seniority: [],
    factIds: [],
  };
}

/** The form that turns a suggestion into a new variant: like `formOfVariant`, without the id, so that saving adds a variant with a free id. */
export function formOfSuggestion(suggestion: ProfileVariant): VariantForm {
  const { id: _id, ...form } = formOfVariant(suggestion);
  return form;
}

/** The form that edits `variant`. */
export function formOfVariant(variant: ProfileVariant): VariantForm {
  const { conditions } = variant;
  return {
    id: variant.id,
    label: variant.label,
    targetRole: variant.targetRole,
    rolePresets: [...variant.rolePresets],
    skillWeights: variant.skillWeights.map((entry) => ({ ...entry })),
    regions: [...(conditions.regions ?? [])],
    workModels: [...(conditions.workModels ?? [])],
    salaryAmount: conditions.minimumSalary ? String(conditions.minimumSalary.amount) : "",
    salaryCurrency: conditions.minimumSalary?.currency ?? DEFAULT_CURRENCY,
    salaryPeriod: conditions.minimumSalary?.period ?? DEFAULT_PERIOD,
    partTime: conditions.hours?.partTime === true,
    hoursPerWeek: conditions.hours?.hoursPerWeek === undefined ? "" : String(conditions.hours.hoursPerWeek),
    employmentTypes: [...(conditions.employmentTypes ?? [])],
    languagesOfWork: (conditions.languagesOfWork ?? []).join(", "),
    seniority: [...(variant.seniority ?? [])],
    factIds: [...variant.factIds],
  };
}

function conditionsOf(form: VariantForm, problems: VariantProblem[]): HardConditions {
  const conditions: HardConditions = {};
  if (form.regions.length > 0) conditions.regions = [...form.regions];
  if (form.workModels.length > 0) conditions.workModels = form.workModels.filter((model): model is "remote" | "hybrid" | "on-site" => model === "remote" || model === "hybrid" || model === "on-site");
  const amountText = form.salaryAmount.trim();
  if (amountText !== "") {
    const amount = Number(amountText);
    const currency = form.salaryCurrency.trim().toUpperCase();
    if (!Number.isFinite(amount)) problems.push({ field: "salaryAmount", code: "salary-not-a-number" });
    else if (amount < 0) problems.push({ field: "salaryAmount", code: "salary-negative" });
    if (!CURRENCY_PATTERN.test(currency)) problems.push({ field: "salaryCurrency", code: "currency" });
    if (Number.isFinite(amount) && amount >= 0 && CURRENCY_PATTERN.test(currency)) conditions.minimumSalary = { amount, currency, period: form.salaryPeriod };
  }
  const hoursText = form.hoursPerWeek.trim();
  const hours: NonNullable<HardConditions["hours"]> = {};
  if (form.partTime) hours.partTime = true;
  if (hoursText !== "") {
    const hoursPerWeek = Number(hoursText);
    if (!Number.isFinite(hoursPerWeek) || hoursPerWeek < MIN_HOURS_PER_WEEK || hoursPerWeek > MAX_HOURS_PER_WEEK) problems.push({ field: "hoursPerWeek", code: "hours-range" });
    else hours.hoursPerWeek = hoursPerWeek;
  }
  if (Object.keys(hours).length > 0) conditions.hours = hours;
  if (form.employmentTypes.length > 0) conditions.employmentTypes = EMPLOYMENT_TYPES.filter((type) => form.employmentTypes.includes(type));
  const codes = form.languagesOfWork.split(/[\s,;]+/).map((code) => code.trim().toLowerCase()).filter((code) => code !== "");
  for (const code of codes) if (!LANGUAGE_CODE_PATTERN.test(code)) problems.push({ field: "languagesOfWork", code: "language-code", detail: code });
  if (codes.length > 0) conditions.languagesOfWork = [...new Set(codes)];
  return conditions;
}

/**
 * The variant a form describes, or every reason it cannot be saved. A new variant gets an id built from its label that
 * is not in `takenIds`. A row of skill weights without a skill is a problem, not dropped; an empty salary, hours, list or seniority
 * wish asks for nothing and is not stored. Nothing here touches a fact: the variant holds the ids it refers to.
 */
export function variantFromForm(form: VariantForm, takenIds: ReadonlySet<string>): { variant: ProfileVariant } | { problems: VariantProblem[] } {
  const problems: VariantProblem[] = [];
  const label = form.label.trim();
  const targetRole = form.targetRole.trim();
  if (label === "") problems.push({ field: "label", code: "empty" });
  if (targetRole === "") problems.push({ field: "targetRole", code: "empty" });
  const skillWeights = form.skillWeights.map(({ skill, weight }) => ({ skill: skill.trim(), weight }));
  if (skillWeights.some(({ skill }) => skill === "")) problems.push({ field: "skillWeights", code: "skill-name" });
  const seen = new Set<string>();
  for (const { skill } of skillWeights.filter(({ skill }) => skill !== "")) {
    if (seen.has(skill.toLowerCase())) problems.push({ field: "skillWeights", code: "skill-twice", detail: skill });
    seen.add(skill.toLowerCase());
  }
  const conditions = conditionsOf(form, problems);
  if (problems.length > 0) return { problems };
  return {
    variant: {
      id: form.id ?? variantIdFor(label, takenIds),
      label,
      targetRole,
      rolePresets: [...form.rolePresets],
      skillWeights,
      conditions,
      ...(form.seniority.length > 0 ? { seniority: [...form.seniority] } : {}),
      factIds: [...form.factIds],
    },
  };
}

/** The profile without the variant `id`, the version raised. Facts and the other variants stay as they are. */
export function profileWithoutVariant(profile: Profile, id: string): Profile {
  return changeProfile(profile, { variants: profile.variants.filter((variant) => variant.id !== id) });
}

/** A fact in a few words, for the list of facts a variant can refer to. */
export function factLabel(master: ProfileMaster, list: FactList, index: number): string {
  switch (list) {
    case "positions": {
      const fact = master.positions[index];
      return fact ? `${fact.title}, ${fact.company}` : "";
    }
    case "skills":
      return master.skills[index]?.name ?? "";
    case "languages":
      return master.languages[index]?.name ?? "";
    case "education":
      return master.education[index]?.degree ?? "";
    case "certifications":
      return master.certifications[index]?.name ?? "";
    case "contact":
      return master.contact[index]?.value ?? "";
  }
}

/** The facts of a master part with the label each is shown by, in the order of the review. */
export function referencableFacts(master: ProfileMaster): { list: FactList; id: string; label: string }[] {
  return FACT_LISTS.filter((list) => list !== "contact").flatMap((list) => master[list].map((fact, index) => ({ list, id: fact.id, label: factLabel(master, list, index) || fact.id })));
}
