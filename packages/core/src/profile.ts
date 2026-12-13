import { JobRadarError } from "./errors.js";
import { WORK_MODELS, type WorkModel } from "./posting.js";
import { foldText } from "./text.js";

/**
 * The versioned profile: the master part holds facts with stable ids, the variants hold goals only and point
 * at facts by id. This is the format of the local profile file, so the CLI and the MCP server can read it too.
 */

/** The version of the file format; raised when a change would break older readers. */
export const PROFILE_SCHEMA_VERSION = 1;

/**
 * How many role variants a change may leave a profile with: two or three search directions beside the master profile.
 * Reading is not limited, so a file with more variants still loads and its variants can be deleted.
 */
export const MAX_PROFILE_VARIANTS = 3;

export const SENIORITY_LEVELS = ["junior", "mid", "senior", "lead", "principal"] as const;
export type SeniorityLevel = (typeof SENIORITY_LEVELS)[number];

export const SALARY_PERIODS = ["hour", "day", "month", "year"] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

export const EMPLOYMENT_TYPES = ["full-time", "part-time", "contract", "freelance", "internship", "temporary"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const CONTACT_KINDS = ["name", "email", "phone", "link", "location"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** Every fact has a stable id and may be marked as uncertain while the user has not confirmed it. */
interface FactBase {
  id: string;
  uncertain?: boolean;
}

export interface PositionFact extends FactBase {
  title: string;
  company: string;
  /** `YYYY-MM`. */
  start: string;
  /** `YYYY-MM`; left out for the current position. */
  end?: string;
  summary?: string;
  achievements: string[];
}

export interface SkillFact extends FactBase {
  name: string;
  years?: number;
  /** The year the skill was last used. */
  lastUsedYear?: number;
}

export interface LanguageFact extends FactBase {
  name: string;
  /** A CEFR level (`A1` to `C2`) or `native`. */
  level: string;
}

export interface EducationFact extends FactBase {
  degree: string;
  institution: string;
  year?: number;
}

export interface CertificationFact extends FactBase {
  name: string;
  year?: number;
}

export interface ContactFact extends FactBase {
  kind: ContactKind;
  value: string;
}

export interface ProfileMaster {
  positions: PositionFact[];
  skills: SkillFact[];
  languages: LanguageFact[];
  education: EducationFact[];
  certifications: CertificationFact[];
  contact: ContactFact[];
}

export interface SkillWeight {
  skill: string;
  /** 1 (nice to have) to 5 (core). */
  weight: number;
}

export interface MinimumSalary {
  amount: number;
  /** An ISO 4217 code such as `EUR`. */
  currency: string;
  period: SalaryPeriod;
}

export interface HoursWish {
  partTime?: boolean;
  hoursPerWeek?: number;
}

/** What a posting must satisfy; every field is optional, and a left-out field asks for nothing. */
export interface HardConditions {
  /** Ids of the core's regions. */
  regions?: string[];
  workModels?: Exclude<WorkModel, "unknown">[];
  minimumSalary?: MinimumSalary;
  hours?: HoursWish;
  employmentTypes?: EmploymentType[];
  /** Languages the work is done in, as lower case ISO 639 codes such as `en`. */
  languagesOfWork?: string[];
}

/** One search direction. It holds goals only and refers to facts by id; it never holds or overrides a fact. */
export interface ProfileVariant {
  id: string;
  label: string;
  targetRole: string;
  /** Ids of role presets (the core's or the user's own). */
  rolePresets: string[];
  skillWeights: SkillWeight[];
  conditions: HardConditions;
  /** Wished seniority; used by the hard filters of the matching. Left out when the user has none. */
  seniority?: SeniorityLevel[];
  /** Ids of the facts this variant builds on. */
  factIds: string[];
}

export interface Profile {
  schemaVersion: typeof PROFILE_SCHEMA_VERSION;
  profileId: string;
  /** Starts at 1 and is raised on every change, so that results cached for an older version are not reused. */
  profileVersion: number;
  master: ProfileMaster;
  variants: ProfileVariant[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const CEFR_PATTERN = /^(?:[ABC][12]|native)$/;
/** A three letter currency code such as EUR. */
export const CURRENCY_PATTERN = /^[A-Z]{3}$/;
/** A lower case language code of work such as en. */
export const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}$/;
/** The range of the hours per week a variant can ask for. */
export const MIN_HOURS_PER_WEEK = 1;
export const MAX_HOURS_PER_WEEK = 80;
const FACT_LISTS = ["positions", "skills", "languages", "education", "certifications", "contact"] as const;

type Fields = Record<string, unknown>;

function invalid(where: string, detail: string): JobRadarError {
  return new JobRadarError("INVALID_PROFILE", `Invalid profile: ${where}: ${detail}`);
}

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads fields of one object; every read names the object's location in the profile in its error message. */
class Reader {
  readonly where: string;
  readonly object: Fields;

  constructor(where: string, object: Fields) {
    this.where = where;
    this.object = object;
  }

  fail(detail: string): never {
    throw invalid(this.where, detail);
  }

  /** Rejects fields the type does not have, so that a typo or a fact in the wrong place is not silently dropped. */
  only(...allowed: readonly string[]): void {
    for (const field of Object.keys(this.object)) {
      if (!allowed.includes(field)) this.fail(`unknown field "${field}"`);
    }
  }

  text(field: string): string {
    const value = this.object[field];
    if (typeof value !== "string" || value.trim() === "") this.fail(`"${field}" must be a non-empty text`);
    return value.trim();
  }

  optionalText(field: string): string | undefined {
    return this.object[field] === undefined ? undefined : this.text(field);
  }

  id(field: string): string {
    const value = this.object[field];
    if (typeof value !== "string" || !ID_PATTERN.test(value)) this.fail(`"${field}" must be lower case letters, digits and hyphens`);
    return value;
  }

  patterned(field: string, pattern: RegExp, expected: string): string {
    const value = this.object[field];
    if (typeof value !== "string" || !pattern.test(value)) this.fail(`"${field}" must be ${expected}`);
    return value;
  }

  optionalMonth(field: string): string | undefined {
    return this.object[field] === undefined ? undefined : this.patterned(field, MONTH_PATTERN, "a month as YYYY-MM");
  }

  number(field: string, { min, max, integer }: { min: number; max?: number; integer: boolean }): number {
    const value = this.object[field];
    const range = max === undefined ? `at least ${min}` : `between ${min} and ${max}`;
    if (typeof value !== "number" || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || (max !== undefined && value > max)) {
      this.fail(`"${field}" must be ${integer ? "a whole number" : "a number"} ${range}`);
    }
    return value;
  }

  optionalNumber(field: string, options: { min: number; max?: number; integer: boolean }): number | undefined {
    return this.object[field] === undefined ? undefined : this.number(field, options);
  }

  optionalFlag(field: string): boolean | undefined {
    const value = this.object[field];
    if (value === undefined) return undefined;
    if (typeof value !== "boolean") this.fail(`"${field}" must be true or false`);
    return value;
  }

  choice<T extends string>(field: string, allowed: readonly T[]): T {
    const value = this.object[field];
    const match = allowed.find((candidate) => candidate === value);
    if (match === undefined) this.fail(`"${field}" must be one of ${allowed.join(", ")}`);
    return match;
  }

  list(field: string): unknown[] {
    const value = this.object[field];
    if (!Array.isArray(value)) this.fail(`"${field}" must be a list`);
    return value;
  }

  textList(field: string, check?: (value: string) => boolean, expected = "non-empty texts"): string[] {
    return this.list(field).map((entry) => {
      if (typeof entry !== "string" || entry.trim() === "" || (check && !check(entry))) this.fail(`"${field}" must hold only ${expected}`);
      return entry.trim();
    });
  }

  choiceList<T extends string>(field: string, allowed: readonly T[]): T[] {
    const values = this.list(field).map((entry) => {
      const match = allowed.find((candidate) => candidate === entry);
      if (match === undefined) this.fail(`"${field}" must hold only ${allowed.join(", ")}`);
      return match;
    });
    if (new Set(values).size !== values.length) this.fail(`"${field}" lists a value twice`);
    return values;
  }

  record(field: string): Fields {
    const value = this.object[field];
    if (!isRecord(value)) this.fail(`"${field}" must be an object`);
    return value;
  }
}

function reader(where: string, value: unknown): Reader {
  if (!isRecord(value)) throw invalid(where, "must be an object");
  return new Reader(where, value);
}

/** Reads the shared fields of a fact; the caller reads the rest from `fields`. */
function factReader(list: string, index: number, value: unknown): { fields: Reader; base: FactBase } {
  const fields = reader(`master.${list}[${index}]`, value);
  const uncertain = fields.optionalFlag("uncertain");
  return { fields, base: { id: fields.id("id"), ...(uncertain === undefined ? {} : { uncertain }) } };
}

function factList<T extends FactBase>(master: Reader, list: (typeof FACT_LISTS)[number], read: (fields: Reader, base: FactBase) => T): T[] {
  return master.list(list).map((entry, index) => {
    const { fields, base } = factReader(list, index, entry);
    return read(fields, base);
  });
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

function parseMaster(input: unknown): ProfileMaster {
  const master = reader("master", input);
  master.only(...FACT_LISTS);
  const facts = {
    positions: factList(master, "positions", (f, base): PositionFact => {
      f.only("id", "uncertain", "title", "company", "start", "end", "summary", "achievements");
      const start = f.patterned("start", MONTH_PATTERN, "a month as YYYY-MM");
      const end = f.optionalMonth("end");
      if (end !== undefined && end < start) f.fail('"end" must not be before "start"');
      return {
        ...base,
        title: f.text("title"),
        company: f.text("company"),
        start,
        ...optional("end", end),
        ...optional("summary", f.optionalText("summary")),
        achievements: f.textList("achievements"),
      };
    }),
    skills: factList(master, "skills", (f, base): SkillFact => {
      f.only("id", "uncertain", "name", "years", "lastUsedYear");
      return {
        ...base,
        name: f.text("name"),
        ...optional("years", f.optionalNumber("years", { min: 0, max: 80, integer: false })),
        ...optional("lastUsedYear", f.optionalNumber("lastUsedYear", { min: 1950, max: 2200, integer: true })),
      };
    }),
    languages: factList(master, "languages", (f, base): LanguageFact => {
      f.only("id", "uncertain", "name", "level");
      return { ...base, name: f.text("name"), level: f.patterned("level", CEFR_PATTERN, "A1 to C2 or native") };
    }),
    education: factList(master, "education", (f, base): EducationFact => {
      f.only("id", "uncertain", "degree", "institution", "year");
      return {
        ...base,
        degree: f.text("degree"),
        institution: f.text("institution"),
        ...optional("year", f.optionalNumber("year", { min: 1900, max: 2200, integer: true })),
      };
    }),
    certifications: factList(master, "certifications", (f, base): CertificationFact => {
      f.only("id", "uncertain", "name", "year");
      return { ...base, name: f.text("name"), ...optional("year", f.optionalNumber("year", { min: 1900, max: 2200, integer: true })) };
    }),
    contact: factList(master, "contact", (f, base): ContactFact => {
      f.only("id", "uncertain", "kind", "value");
      return { ...base, kind: f.choice("kind", CONTACT_KINDS), value: f.text("value") };
    }),
  };
  const seen = new Set<string>();
  for (const list of FACT_LISTS) {
    facts[list].forEach((fact, index) => {
      if (seen.has(fact.id)) throw invalid(`master.${list}[${index}]`, `the fact id "${fact.id}" is used twice`);
      seen.add(fact.id);
    });
  }
  return facts;
}

function parseConditions(input: Reader): HardConditions {
  const c = new Reader(`${input.where}.conditions`, input.record("conditions"));
  c.only("regions", "workModels", "minimumSalary", "hours", "employmentTypes", "languagesOfWork");
  const result: HardConditions = {};
  if (c.object["regions"] !== undefined) result.regions = c.textList("regions", (id) => ID_PATTERN.test(id), "region ids");
  if (c.object["workModels"] !== undefined) result.workModels = c.choiceList("workModels", WORK_MODELS.filter((model) => model !== "unknown"));
  if (c.object["minimumSalary"] !== undefined) {
    const s = new Reader(`${c.where}.minimumSalary`, c.record("minimumSalary"));
    s.only("amount", "currency", "period");
    result.minimumSalary = {
      amount: s.number("amount", { min: 0, integer: false }),
      currency: s.patterned("currency", CURRENCY_PATTERN, "a three letter currency code such as EUR"),
      period: s.choice("period", SALARY_PERIODS),
    };
  }
  if (c.object["hours"] !== undefined) {
    const h = new Reader(`${c.where}.hours`, c.record("hours"));
    h.only("partTime", "hoursPerWeek");
    result.hours = {
      ...optional("partTime", h.optionalFlag("partTime")),
      ...optional("hoursPerWeek", h.optionalNumber("hoursPerWeek", { min: MIN_HOURS_PER_WEEK, max: MAX_HOURS_PER_WEEK, integer: false })),
    };
  }
  if (c.object["employmentTypes"] !== undefined) result.employmentTypes = c.choiceList("employmentTypes", EMPLOYMENT_TYPES);
  if (c.object["languagesOfWork"] !== undefined) {
    result.languagesOfWork = c.textList("languagesOfWork", (code) => LANGUAGE_CODE_PATTERN.test(code), "lower case language codes such as en");
  }
  return result;
}

function parseVariant(value: unknown, index: number, factIds: ReadonlySet<string>): ProfileVariant {
  const v = reader(`variants[${index}]`, value);
  const carriedFact = FACT_LISTS.find((list) => list in v.object);
  if (carriedFact) v.fail(`"${carriedFact}" is a fact; a variant holds goals only and refers to facts by id`);
  v.only("id", "label", "targetRole", "rolePresets", "skillWeights", "conditions", "seniority", "factIds");
  const skillWeights = v.list("skillWeights").map((entry, weightIndex) => {
    const w = reader(`${v.where}.skillWeights[${weightIndex}]`, entry);
    w.only("skill", "weight");
    return { skill: w.text("skill"), weight: w.number("weight", { min: 1, max: 5, integer: true }) };
  });
  const skills = skillWeights.map(({ skill }) => skill.toLowerCase());
  if (new Set(skills).size !== skills.length) v.fail('"skillWeights" lists a skill twice');
  const referenced = v.textList("factIds");
  const missing = referenced.find((id) => !factIds.has(id));
  if (missing !== undefined) v.fail(`"factIds" refers to the fact "${missing}", which the master profile does not have`);
  if (new Set(referenced).size !== referenced.length) v.fail('"factIds" lists a fact twice');
  const seniority = v.object["seniority"] === undefined ? undefined : v.choiceList("seniority", SENIORITY_LEVELS);
  if (seniority?.length === 0) v.fail('"seniority" must name at least one level; leave it out for no wish');
  const rolePresets = v.textList("rolePresets", (id) => ID_PATTERN.test(id), "role preset ids");
  return {
    id: v.id("id"),
    label: v.text("label"),
    targetRole: v.text("targetRole"),
    rolePresets,
    skillWeights,
    conditions: parseConditions(v),
    ...optional("seniority", seniority),
    factIds: referenced,
  };
}

/**
 * A profile from untrusted data. Throws `INVALID_PROFILE` with a message that names the field at fault: a wrong type,
 * a missing field, a duplicate id, a variant that refers to a missing fact or carries facts of its own.
 */
export function parseProfile(input: unknown): Profile {
  const profile = reader("the profile", input);
  profile.only("schemaVersion", "profileId", "profileVersion", "master", "variants");
  if (profile.object["schemaVersion"] !== PROFILE_SCHEMA_VERSION) {
    profile.fail(`"schemaVersion" must be ${PROFILE_SCHEMA_VERSION}, got ${JSON.stringify(profile.object["schemaVersion"]) ?? "nothing"}`);
  }
  const master = parseMaster(profile.object["master"]);
  const factIds = new Set(FACT_LISTS.flatMap((list) => master[list].map((fact) => fact.id)));
  const variants = profile.list("variants").map((entry, index) => parseVariant(entry, index, factIds));
  const seen = new Set<string>();
  for (const [index, variant] of variants.entries()) {
    if (seen.has(variant.id)) throw invalid(`variants[${index}]`, `the variant id "${variant.id}" is used twice`);
    seen.add(variant.id);
  }
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: profile.id("profileId"),
    profileVersion: profile.number("profileVersion", { min: 1, integer: true }),
    master,
    variants,
  };
}

/** A profile from the text of a profile file. Throws `INVALID_PROFILE`, also when the text is no JSON. */
export function parseProfileText(text: string): Profile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid("the profile", "the text is not valid JSON");
  }
  return parseProfile(parsed);
}

export interface ProfileChange {
  master?: ProfileMaster;
  variants?: ProfileVariant[];
}

/**
 * A new profile with the master part and/or the variants replaced and `profileVersion` raised by one. The input is
 * never changed. The result is checked like a parsed profile, so a change that leaves a variant pointing at a removed
 * fact throws `INVALID_PROFILE`, and so does a change that leaves more than `MAX_PROFILE_VARIANTS` variants and adds
 * to their number.
 */
export function changeProfile(profile: Profile, change: ProfileChange): Profile {
  const changed = parseProfile({
    ...structuredClone(profile),
    ...(change.master === undefined ? {} : { master: structuredClone(change.master) }),
    ...(change.variants === undefined ? {} : { variants: structuredClone(change.variants) }),
    profileVersion: profile.profileVersion + 1,
  });
  if (changed.variants.length > MAX_PROFILE_VARIANTS && changed.variants.length > profile.variants.length) {
    throw invalid("variants", `a profile holds at most ${MAX_PROFILE_VARIANTS} variants; delete one before adding another`);
  }
  return changed;
}

/** Like `changeProfile` for one variant: replaces the variant with the same id or adds it at the end. Facts stay as they are. */
export function changeVariant(profile: Profile, variant: ProfileVariant): Profile {
  const exists = profile.variants.some(({ id }) => id === variant.id);
  const variants = exists ? profile.variants.map((current) => (current.id === variant.id ? variant : current)) : [...profile.variants, variant];
  return changeProfile(profile, { variants });
}

/** The ids of the facts a variant may refer to and a suggestion may build on: every fact of the master part except contact details. */
export function suggestionFactIds(master: ProfileMaster): Set<string> {
  return new Set([...master.positions, ...master.skills, ...master.languages, ...master.education, ...master.certifications].map(({ id }) => id));
}

/** The longest skill name a confirmation adds; a longer text is a sentence, not a skill. */
export const MAX_SKILL_NAME_LENGTH = 80;

/** A skill name as it is compared: whitespace squashed, accents and case folded. */
function comparableSkill(name: string): string {
  return foldText(name.replace(/\s+/g, " ").trim());
}

/** Whether two skill names are the same skill by spelling: equal ignoring case, accents and spacing. */
export function sameSkillName(a: string, b: string): boolean {
  const left = comparableSkill(a);
  return left !== "" && left === comparableSkill(b);
}

/** The fact of the master profile that names the skill (ignoring case, accents and spacing), or undefined when the profile does not list it. */
export function findSkillFact(master: ProfileMaster, name: string): SkillFact | undefined {
  return master.skills.find((skill) => sameSkillName(skill.name, name));
}

/** A stable id for a new skill fact: `skill-` and the name in lower case letters and hyphens, made unique among the ids `taken`. */
export function skillFactIdFor(name: string, taken: ReadonlySet<string>): string {
  const slug = foldText(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\+/g, "-plus").replace(/#/g, "-sharp").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const base = slug === "" ? "skill" : `skill-${slug}`;
  let id = base;
  for (let number = 2; taken.has(id); number += 1) id = `${base}-${number}`;
  return id;
}

/** What `addSkillFact` returns: the profile with the skill, and the id of the fact that names it. */
export interface AddedSkill {
  profile: Profile;
  factId: string;
  /** False when the profile already listed the skill: nothing was added and the profile is returned as it is. */
  added: boolean;
}

/**
 * The profile with one more skill fact, named as given (trimmed, whitespace squashed), with a stable id that no other
 * fact uses. A skill the profile already lists is not added twice. Variants are not changed: a variant takes up the
 * fact only when the user selects it there. The input is never changed, and `profileVersion` stays as it is, because
 * `ProfileStore.save` raises it once when the profile is stored. Throws `INVALID_PROFILE` for an empty name or one
 * longer than `MAX_SKILL_NAME_LENGTH`.
 */
export function addSkillFact(profile: Profile, name: string): AddedSkill {
  const skill = name.replace(/\s+/g, " ").trim();
  if (skill === "" || skill.length > MAX_SKILL_NAME_LENGTH) throw invalid("master.skills", `a skill name must have 1 to ${MAX_SKILL_NAME_LENGTH} characters`);
  const existing = findSkillFact(profile.master, skill);
  if (existing) return { profile, factId: existing.id, added: false };
  const taken = new Set(FACT_LISTS.flatMap((list) => profile.master[list].map(({ id }) => id)));
  const factId = skillFactIdFor(skill, taken);
  const master: ProfileMaster = { ...structuredClone(profile.master), skills: [...structuredClone(profile.master.skills), { id: factId, name: skill }] };
  return { profile: parseProfile({ ...structuredClone(profile), master }), factId, added: true };
}
