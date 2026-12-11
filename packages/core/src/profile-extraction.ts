import { generateStructured, type AiProvider } from "./ai-provider.js";
import { JobRadarError } from "./errors.js";
import { parseProfile, PROFILE_SCHEMA_VERSION, SENIORITY_LEVELS, type ProfileMaster, type SeniorityLevel } from "./profile.js";
import { buildCvExtractionPrompt, CV_EXTRACTION_PROMPT_VERSION, CV_EXTRACTION_SCHEMA } from "./prompts/cv-extraction.js";

/** A value the model estimated from the CV as a whole rather than read from one entry. */
export interface EstimatedValue<T> {
  value: T;
  /** Set when the model was unsure; the review step shows these first. */
  uncertain?: boolean;
}

/** What `extractProfile` returns: facts for the review step. Nothing of it is saved by the function. */
export interface ProfileDraft {
  /** Facts with stable ids; values the model was unsure about carry `uncertain`. */
  master: ProfileMaster;
  seniority?: EstimatedValue<SeniorityLevel>;
  yearsOfExperience?: EstimatedValue<number>;
  /** The prompt version this draft was made with, for cache keys. */
  promptVersion: string;
  /** True when the first answer was invalid and the repair attempt produced the draft. */
  repaired: boolean;
}

export interface ExtractProfileOptions {
  /** The pinned model id of the CV extraction task. */
  model: string;
  /** The text of the CV. It goes to the provider and nowhere else: not into errors, logs or telemetry. */
  cvText: string;
  /** The UI language as a code such as `en` or `de`: the language the model composes its own text in. */
  uiLanguage: string;
}

const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const MAX_SLUG_LENGTH = 48;

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null ? (value as Fields) : {};
}

/** A lower case ASCII slug of a text, for ids: accents are dropped, anything else that is not a letter or digit becomes a hyphen. */
function slug(...parts: readonly string[]): string {
  return parts
    .join(" ")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, "");
}

/** Stable ids: the same CV entry yields the same id on every run. A repeated slug gets a numeric suffix in order of appearance. */
function idMaker(prefix: string): (...parts: readonly string[]) => string {
  const used = new Set<string>();
  return (...parts) => {
    const base = `${prefix}-${slug(...parts) || "entry"}`;
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
}

/** `uncertain: true` only when set, like the stored profile. */
function flag(entry: Fields): { uncertain?: true } {
  return entry["uncertain"] === true ? { uncertain: true } : {};
}

/** A present value, or nothing for the `null` the schema allows (and for an empty text, which models write for "none"). */
function present<K extends string, V>(key: K, value: V | null | undefined): { [P in K]?: V } {
  const empty = value === null || value === undefined || (typeof value === "string" && value.trim() === "");
  return (empty ? {} : { [key]: value }) as { [P in K]?: V };
}

function list(value: unknown): Fields[] {
  return Array.isArray(value) ? value.map(fields) : [];
}

/** The master part of an answer that follows the schema: ids assigned, `null` left out. Not yet checked for the rules the schema cannot state. */
function masterFrom(answer: Fields): ProfileMaster {
  const positionId = idMaker("pos");
  const skillId = idMaker("skill");
  const languageId = idMaker("lang");
  const educationId = idMaker("edu");
  const certificationId = idMaker("cert");
  const contactId = idMaker("contact");
  return {
    positions: list(answer["positions"]).map((p) => ({
      id: positionId(String(p["title"]), String(p["company"])),
      ...flag(p),
      title: String(p["title"]),
      company: String(p["company"]),
      start: String(p["start"]),
      ...present("end", p["end"] as string | null),
      ...present("summary", p["summary"] as string | null),
      achievements: (p["achievements"] as string[] | undefined) ?? [],
    })),
    skills: list(answer["skills"]).map((s) => ({
      id: skillId(String(s["name"])),
      ...flag(s),
      name: String(s["name"]),
      ...present("years", s["years"] as number | null),
      ...present("lastUsedYear", s["lastUsedYear"] as number | null),
    })),
    languages: list(answer["languages"]).map((l) => ({ id: languageId(String(l["name"])), ...flag(l), name: String(l["name"]), level: String(l["level"]) })),
    education: list(answer["education"]).map((e) => ({
      id: educationId(String(e["degree"]), String(e["institution"])),
      ...flag(e),
      degree: String(e["degree"]),
      institution: String(e["institution"]),
      ...present("year", e["year"] as number | null),
    })),
    certifications: list(answer["certifications"]).map((c) => ({
      id: certificationId(String(c["name"])),
      ...flag(c),
      name: String(c["name"]),
      ...present("year", c["year"] as number | null),
    })),
    contact: list(answer["contact"]).map((c) => ({
      id: contactId(String(c["kind"])),
      ...flag(c),
      kind: c["kind"] as ProfileMaster["contact"][number]["kind"],
      value: String(c["value"]),
    })),
  };
}

function profileWith(master: ProfileMaster) {
  return parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: "draft", profileVersion: 1, master, variants: [] });
}

/** The master part through the profile parser, so that a draft follows exactly the rules of a stored profile. */
function checkedMaster(answer: unknown): ProfileMaster {
  return profileWith(masterFrom(fields(answer))).master;
}

const NO_FACTS: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };
const FACT_LISTS = Object.keys(NO_FACTS) as (keyof ProfileMaster)[];

/**
 * The rules the schema cannot state (months, order of dates), one line per bad fact, so that one repair can fix all of
 * them. Each fact is checked alone, because the profile parser stops at the first problem. The parser's messages name
 * a field and a position in the list, never a value, so no CV text reaches the repair prompt or an error.
 */
function masterProblems(answer: unknown): string[] {
  const master = masterFrom(fields(answer));
  const problems: string[] = [];
  for (const list of FACT_LISTS) {
    master[list].forEach((fact, index) => {
      try {
        profileWith({ ...NO_FACTS, [list]: [fact] });
      } catch (error) {
        if (!(error instanceof JobRadarError && error.code === "INVALID_PROFILE")) throw error;
        problems.push(error.message.replace(`master.${list}[0]`, `master.${list}[${index}]`));
      }
    });
  }
  return problems;
}

/** The English name of a language code, when the runtime knows it; helps the model. */
function languageName(code: string): string | undefined {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return name === code ? undefined : name;
  } catch {
    return undefined;
  }
}

function estimated<T>(raw: unknown, read: (value: unknown) => T | undefined): EstimatedValue<T> | undefined {
  if (raw === null || raw === undefined) return undefined;
  const entry = fields(raw);
  const value = read(entry["level"] ?? entry["value"]);
  return value === undefined ? undefined : { value, ...flag(entry) };
}

/**
 * Turns the text of a CV into a draft profile with the given provider. The model's answer must follow the output
 * schema of the prompt and the rules of a stored profile; an invalid answer gets one repair attempt, then the call
 * fails with `INVALID_MODEL_OUTPUT`. Facts get stable ids from their content, values the model was unsure about carry
 * `uncertain`, and quotes keep the language of the CV while text the model composes follows `uiLanguage`.
 *
 * Nothing is saved. The CV text is sent to the provider and appears in no error message of this function.
 * Fails with `INVALID_OPTION` for an empty CV text or a malformed language code, and with `UNSUPPORTED_CAPABILITY`
 * when the provider cannot do structured output.
 */
export async function extractProfile(provider: AiProvider, options: ExtractProfileOptions): Promise<ProfileDraft> {
  const { model, cvText, uiLanguage } = options;
  if (cvText.trim() === "") throw new JobRadarError("INVALID_OPTION", "The CV text is empty");
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");

  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildCvExtractionPrompt({ cvText, uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  const { value, repaired } = await generateStructured(provider, { model, prompt, schema: CV_EXTRACTION_SCHEMA }, masterProblems);

  const answer = fields(value);
  const seniority = estimated(answer["seniority"], (level) => SENIORITY_LEVELS.find((known) => known === level));
  const years = estimated(answer["yearsOfExperience"], (years) => (typeof years === "number" ? years : undefined));
  return {
    master: checkedMaster(value),
    ...(seniority ? { seniority } : {}),
    ...(years ? { yearsOfExperience: years } : {}),
    promptVersion: CV_EXTRACTION_PROMPT_VERSION,
    repaired,
  };
}
