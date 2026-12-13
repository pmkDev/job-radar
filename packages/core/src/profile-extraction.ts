import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructured, type AiPdfDocument, type AiProvider } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { JobRadarError } from "./errors.js";
import { languageName, LANGUAGE_CODE } from "./language.js";
import { parseProfile, PROFILE_SCHEMA_VERSION, SENIORITY_LEVELS, type ProfileMaster, type SeniorityLevel } from "./profile.js";
import { buildCvExtractionPrompt, CV_EXTRACTION_PROMPT_VERSION, CV_EXTRACTION_SCHEMA } from "./prompts/cv-extraction.js";
import { buildFreeTextFactsPrompt, FREE_TEXT_FACTS_PROMPT_VERSION, FREE_TEXT_FACTS_SCHEMA } from "./prompts/free-text-facts.js";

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
  /** The text of the CV. It goes to the provider and nowhere else: not into errors, logs or telemetry. Give this or `document`. */
  cvText?: string;
  /** The CV as a PDF, for a provider with the `pdfInput` capability. Handled like `cvText`. Give this or `cvText`. */
  document?: AiPdfDocument;
  /** The UI language as a code such as `en` or `de`: the language the model composes its own text in. */
  uiLanguage: string;
}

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

/** What names a fact (`names`, which also make the readable part of its id) and what tells apart facts of the same name (`distinct`). */
interface IdParts {
  names: readonly string[];
  distinct?: readonly string[];
}

/** A text without accents, case or repeated spaces, for comparing and hashing entries. */
function normalized(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ß", "ss").replace(/\s+/g, " ").trim();
}

/** A short hash of a text (FNV-1a over its UTF-16 units, 6 hex digits), so that ids need no Node-only module and stay the same on every run. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").slice(0, 6);
}

/**
 * Ids for the entries of one list, which depend on what an entry says and not on where it stands in the list, so that
 * re-extracting the same CV, also with the entries in another order, gives the same ids. An id is the prefix and the
 * slug of the names. A short hash of the whole entry is added when the slug would not tell entries apart: it is empty
 * (a title in Chinese or Cyrillic letters), or entries with other content share it (the same title at one company
 * from different months, or titles that are the same in their first 48 characters). Only entries that are exactly the same
 * get numeric suffixes, in order of appearance, because nothing else can tell them apart. An id in `taken` is never
 * handed out.
 */
function assignIds(prefix: string, entries: readonly IdParts[], taken: ReadonlySet<string>): string[] {
  const slugs = entries.map(({ names }) => slug(...names));
  const keys = entries.map(({ names, distinct = [] }) => [...names, ...distinct].map(normalized).join("|"));
  const contentBySlug = new Map<string, Set<string>>();
  slugs.forEach((entrySlug, index) => contentBySlug.set(entrySlug, (contentBySlug.get(entrySlug) ?? new Set()).add(keys[index] ?? "")));
  const used = new Set<string>(taken);
  return entries.map((_entry, index) => {
    const entrySlug = slugs[index] ?? "";
    const hashed = [entrySlug, shortHash(keys[index] ?? "")].filter(Boolean).join("-");
    const plain = `${prefix}-${entrySlug}`;
    const base = entrySlug === "" || (contentBySlug.get(entrySlug)?.size ?? 0) > 1 || taken.has(plain) ? `${prefix}-${hashed}` : plain;
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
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
function masterFrom(answer: Fields, taken: ReadonlySet<string> = new Set()): ProfileMaster {
  const text = (entry: Fields, key: string): string => String(entry[key]);
  const positions = list(answer["positions"]);
  const skills = list(answer["skills"]);
  const languages = list(answer["languages"]);
  const education = list(answer["education"]);
  const certifications = list(answer["certifications"]);
  const contact = list(answer["contact"]);
  const positionIds = assignIds("pos", positions.map((p) => ({ names: [text(p, "title"), text(p, "company")], distinct: [text(p, "start")] })), taken);
  const skillIds = assignIds("skill", skills.map((s) => ({ names: [text(s, "name")] })), taken);
  const languageIds = assignIds("lang", languages.map((l) => ({ names: [text(l, "name")] })), taken);
  const educationIds = assignIds("edu", education.map((e) => ({ names: [text(e, "degree"), text(e, "institution")], distinct: [String(e["year"] ?? "")] })), taken);
  const certificationIds = assignIds("cert", certifications.map((c) => ({ names: [text(c, "name")], distinct: [String(c["year"] ?? "")] })), taken);
  const contactIds = assignIds("contact", contact.map((c) => ({ names: [text(c, "kind")], distinct: [text(c, "value")] })), taken);
  return {
    positions: positions.map((p, index) => ({
      id: positionIds[index] ?? "",
      ...flag(p),
      title: text(p, "title"),
      company: text(p, "company"),
      start: text(p, "start"),
      ...present("end", p["end"] as string | null),
      ...present("summary", p["summary"] as string | null),
      achievements: (p["achievements"] as string[] | undefined) ?? [],
    })),
    skills: skills.map((s, index) => ({
      id: skillIds[index] ?? "",
      ...flag(s),
      name: text(s, "name"),
      ...present("years", s["years"] as number | null),
      ...present("lastUsedYear", s["lastUsedYear"] as number | null),
    })),
    languages: languages.map((l, index) => ({ id: languageIds[index] ?? "", ...flag(l), name: text(l, "name"), level: text(l, "level") })),
    education: education.map((e, index) => ({
      id: educationIds[index] ?? "",
      ...flag(e),
      degree: text(e, "degree"),
      institution: text(e, "institution"),
      ...present("year", e["year"] as number | null),
    })),
    certifications: certifications.map((c, index) => ({
      id: certificationIds[index] ?? "",
      ...flag(c),
      name: text(c, "name"),
      ...present("year", c["year"] as number | null),
    })),
    contact: contact.map((c, index) => ({
      id: contactIds[index] ?? "",
      ...flag(c),
      kind: c["kind"] as ProfileMaster["contact"][number]["kind"],
      value: text(c, "value"),
    })),
  };
}

/** The ids of all facts of a master part. */
function idsOf(master: ProfileMaster): Set<string> {
  return new Set(FACT_LISTS.flatMap((list) => master[list].map(({ id }) => id)));
}

function profileWith(master: ProfileMaster) {
  return parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: "draft", profileVersion: 1, master, variants: [] });
}

/** The master part through the profile parser, so that a draft follows exactly the rules of a stored profile. */
function checkedMaster(answer: unknown, taken?: ReadonlySet<string>): ProfileMaster {
  return profileWith(masterFrom(fields(answer), taken)).master;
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

function estimated<T>(raw: unknown, read: (value: unknown) => T | undefined): EstimatedValue<T> | undefined {
  if (raw === null || raw === undefined) return undefined;
  const entry = fields(raw);
  const value = read(entry["level"] ?? entry["value"]);
  return value === undefined ? undefined : { value, ...flag(entry) };
}

function requireCv({ cvText, document, uiLanguage }: Omit<ExtractProfileOptions, "model">): void {
  if (cvText !== undefined && document !== undefined) throw new JobRadarError("INVALID_OPTION", "Give the CV as text or as a document, not both");
  if (document !== undefined ? document.base64 === "" : (cvText ?? "").trim() === "") throw new JobRadarError("INVALID_OPTION", "The CV is empty");
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");
}

/** The most characters an answer is assumed to hold: a profile with many positions. An upper bound, not a forecast. */
const MAX_ANSWER_CHARS = 20_000;
/** A PDF has no text length before the provider reads it: one page is assumed per 50 kB, and a page counts like 12,000 characters (about 3,000 tokens). */
const PDF_BYTES_PER_PAGE = 50_000;
const PDF_CHARS_PER_PAGE = 12_000;
/** The answer for a CV of unknown text length. */
const PDF_ANSWER_CHARS = 8_000;
/** The size in bytes of a document that is base64 encoded. */
const bytesOf = (base64: string) => Math.floor((base64.length * 3) / 4);

/**
 * Plans the one call of `extractProfile` for the cost guard: the prompt and the schema for this CV, priced with the model
 * of the task's setting. A PDF is counted by its size (a page per 50 kB). The caller asks the user when the plan needs
 * confirmation and does not call `extractProfile` when the task is switched off. Fails with `INVALID_OPTION` for the same
 * input as `extractProfile`.
 */
export function planProfileExtraction(setting: AiTaskSetting, options: Omit<ExtractProfileOptions, "model">): BulkOperationPlan {
  requireCv(options);
  const { cvText, document, uiLanguage } = options;
  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildCvExtractionPrompt({ ...(cvText !== undefined ? { cvText } : {}), uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  const attached = document ? Math.max(1, Math.ceil(bytesOf(document.base64) / PDF_BYTES_PER_PAGE)) * PDF_CHARS_PER_PAGE : 0;
  return planBulkOperation(setting, {
    task: "cv-extraction",
    calls: 1,
    inputCharsPerCall: prompt.length + attached + JSON.stringify(CV_EXTRACTION_SCHEMA).length,
    outputCharsPerCall: Math.min(MAX_ANSWER_CHARS, cvText === undefined ? PDF_ANSWER_CHARS : 2_000 + cvText.length),
  });
}

/**
 * Turns the text of a CV into a draft profile with the given provider. The model's answer must follow the output
 * schema of the prompt and the rules of a stored profile; an invalid answer gets one repair attempt, then the call
 * fails with `INVALID_MODEL_OUTPUT`. Facts get stable ids from their content, values the model was unsure about carry
 * `uncertain`, and quotes keep the language of the CV while text the model composes follows `uiLanguage`.
 *
 * Nothing is saved. The CV (text or PDF) is sent to the provider and appears in no error message of this function.
 * Fails with `INVALID_OPTION` for an empty CV, both text and document, or a malformed language code, and with
 * `UNSUPPORTED_CAPABILITY` when the provider cannot do structured output, or PDF input for a document.
 */
export async function extractProfile(provider: AiProvider, options: ExtractProfileOptions): Promise<ProfileDraft> {
  const { model, cvText, document, uiLanguage } = options;
  requireCv(options);

  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildCvExtractionPrompt({ ...(cvText !== undefined ? { cvText } : {}), uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  const { value, repaired } = await generateStructured(provider, { model, prompt, schema: CV_EXTRACTION_SCHEMA, ...(document ? { document } : {}) }, masterProblems);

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

export interface ExtractFactsOptions {
  /** The pinned model id of the CV extraction task, which also structures free text. */
  model: string;
  /** What the user wrote or dictated. It goes to the provider and nowhere else: not into errors, logs or telemetry. */
  text: string;
  /** The UI language as a code such as `en` or `de`: the language the model composes its own text in. */
  uiLanguage: string;
  /** The facts the profile already holds: new ids avoid theirs and a fact that repeats one of them is left out. */
  existing: ProfileMaster;
}

/** What `extractFacts` returns: new facts for the review step. Nothing of it is saved by the function. */
export interface FactsDraft {
  /** Only facts the profile does not hold yet; their ids are not used in the profile. */
  master: ProfileMaster;
  /** How many facts the model returned that the profile already holds. They are left out, and the existing ones are not touched. */
  skippedDuplicates: number;
  promptVersion: string;
  repaired: boolean;
}

/** A fact's identity for the comparison with existing facts: the fields that name it, without case, accents or spacing. */
function sameness(list: keyof ProfileMaster, fact: Fields): string {
  const names: Record<keyof ProfileMaster, readonly string[]> = {
    positions: ["title", "company"],
    skills: ["name"],
    languages: ["name"],
    education: ["degree", "institution"],
    certifications: ["name"],
    contact: ["kind", "value"],
  };
  return names[list].map((key) => comparable(String(fact[key] ?? ""))).join("|");
}

/** A text for comparison: no accents, case, spaces, hyphens or underscores; other characters stay, so "C++" is not "C", and there is no length limit. */
function comparable(text: string): string {
  const reduced = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ß", "ss").replace(/[\s\-_]+/g, "");
  return reduced || text.trim().toLowerCase();
}

function requireFactsText({ text, uiLanguage }: Pick<ExtractFactsOptions, "text" | "uiLanguage">): void {
  if (text.trim() === "") throw new JobRadarError("INVALID_OPTION", "The text is empty");
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");
}

/** Plans the one call of `extractFacts` for the cost guard, like `planProfileExtraction`; it runs under the CV extraction task. Fails with `INVALID_OPTION` for the same input as `extractFacts`. */
export function planFactsExtraction(setting: AiTaskSetting, options: Pick<ExtractFactsOptions, "text" | "uiLanguage">): BulkOperationPlan {
  requireFactsText(options);
  const { text, uiLanguage } = options;
  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildFreeTextFactsPrompt({ text, uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  return planBulkOperation(setting, {
    task: "cv-extraction",
    calls: 1,
    inputCharsPerCall: prompt.length + JSON.stringify(FREE_TEXT_FACTS_SCHEMA).length,
    outputCharsPerCall: Math.min(MAX_ANSWER_CHARS, 2_000 + text.length),
  });
}

/**
 * Structures facts that the user wrote or dictated into new facts with the given provider, for the same review as a
 * CV import. The answer follows the rules of `extractProfile`. Ids are new: none repeats an id of `existing`. A fact
 * that the profile holds already (same title and company, same skill name, and so on) is left out and counted, so
 * that existing facts are neither duplicated nor changed.
 *
 * Nothing is saved. The text appears in no error message of this function.
 * Fails with `INVALID_OPTION` for an empty text or a malformed language code, and with `UNSUPPORTED_CAPABILITY`
 * when the provider cannot do structured output.
 */
export async function extractFacts(provider: AiProvider, options: ExtractFactsOptions): Promise<FactsDraft> {
  const { model, text, uiLanguage, existing } = options;
  requireFactsText(options);

  const uiLanguageName = languageName(uiLanguage);
  const prompt = buildFreeTextFactsPrompt({ text, uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
  const { value, repaired } = await generateStructured(provider, { model, prompt, schema: FREE_TEXT_FACTS_SCHEMA }, masterProblems);

  const known = new Set(FACT_LISTS.flatMap((kind) => existing[kind].map((fact) => `${kind}:${sameness(kind, fact as unknown as Fields)}`)));
  const answer = fields(value);
  let skippedDuplicates = 0;
  const fresh: Fields = {};
  for (const kind of FACT_LISTS) {
    fresh[kind] = list(answer[kind]).filter((fact) => {
      const key = `${kind}:${sameness(kind, fact)}`;
      if (known.has(key)) {
        skippedDuplicates += 1;
        return false;
      }
      known.add(key);
      return true;
    });
  }
  return { master: checkedMaster(fresh, idsOf(existing)), skippedDuplicates, promptVersion: FREE_TEXT_FACTS_PROMPT_VERSION, repaired };
}
