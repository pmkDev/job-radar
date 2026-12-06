import { JobRadarError } from "./errors.js";
import { foldText } from "./text.js";

/**
 * A kind of role as data. A title belongs to the role when it matches one of `titlePatterns` and
 * none of `excludePatterns`. Patterns are regular expressions (without delimiters) that are
 * matched against the title in lower case and without accents ("Künstliche" -> "kunstliche"), so
 * write them in lower case and plain letters. `searchTerms` are what to ask sources that search.
 */
export interface RolePreset {
  /** Lower case letters, digits and hyphens. */
  id: string;
  /** English name; apps translate the generic ids. */
  label: string;
  titlePatterns: readonly string[];
  excludePatterns?: readonly string[];
  searchTerms: readonly string[];
}

/** Titles of sales and recruiting roles that name a tech keyword without being a tech role. */
const NOT_TECH = ["sales", "recruit", "account (?:executive|manager)", "vertrieb"];

const BUILDER = "(?:engineer|developer|entwickler(?:in)?)(?![a-z])";

/** The role presets the repository ships: common tech roles in English and German. */
export const ROLE_PRESETS: readonly RolePreset[] = [
  {
    id: "backend",
    label: "Backend",
    titlePatterns: [
      "back-?end",
      "server-?side",
      `(?<![a-z0-9])(?:java|python|golang|ruby|php|kotlin|scala|rust|elixir|node(?:\\.?js)?|c#|\\.net|dotnet)[ -]+(?:software[ -]+)?${BUILDER}`,
    ],
    searchTerms: ["Backend Engineer", "Backend Developer"],
  },
  {
    id: "frontend",
    label: "Frontend",
    titlePatterns: ["front-?end", `\\b(?:react|angular|vue|typescript|javascript|web)[ -]+${BUILDER}`, "\\bui[ -]+engineer", "webentwickler"],
    searchTerms: ["Frontend Engineer", "Frontend Developer"],
  },
  {
    id: "fullstack",
    label: "Full-stack and general software",
    titlePatterns: ["full-?stack", `software[ -]+${BUILDER}`, "softwareentwickler(?:in)?(?![a-z])"],
    searchTerms: ["Software Engineer", "Full Stack Developer"],
  },
  {
    id: "data",
    label: "Data",
    titlePatterns: [
      "data[ -]+(?:engineer|scientist|analyst|architect)",
      "analytics engineer",
      "business intelligence",
      "\\bbi[ -]+(?:developer|engineer|analyst)",
      "dateningenieur",
      "datenanalyst",
      "data-?scientist",
    ],
    searchTerms: ["Data Engineer", "Data Scientist", "Data Analyst"],
  },
  {
    id: "ml-ai",
    label: "Machine learning and AI",
    titlePatterns: [
      "machine learning",
      "\\bml[ -]+(?:engineer|scientist|researcher)",
      "\\bai[ -]+(?:engineer|scientist|researcher)",
      "\\bki[ -]*(?:entwickler|ingenieur|engineer)",
      "k(?:u|ue)nstliche intelligenz",
      "deep learning",
      "computer vision",
      "\\bnlp\\b",
      "\\bllm",
      "generative ai",
      "genai",
    ],
    excludePatterns: NOT_TECH,
    searchTerms: ["Machine Learning Engineer", "AI Engineer"],
  },
  {
    id: "platform-devops",
    label: "Platform and DevOps",
    titlePatterns: [
      "devops",
      "\\bsre\\b",
      "site reliability",
      "reliability engineer",
      "platform[ -]+(?:engineer|developer|entwickler)",
      "infrastructure[ -]+engineer",
      "cloud[ -]+(?:engineer|architect|architekt|entwickler)",
      "kubernetes[ -]+(?:engineer|developer|administrator|architect|specialist)",
      "systemadministrator",
      "system administrator",
    ],
    excludePatterns: NOT_TECH,
    searchTerms: ["DevOps Engineer", "Platform Engineer", "Site Reliability Engineer"],
  },
  {
    id: "engineering-management",
    label: "Engineering management",
    titlePatterns: [
      "engineering manager",
      "manager,? (?:software |platform |data )?engineering",
      "head of (?:software |platform |data )?engineering",
      "(?:director|vp|vice president),? (?:of )?(?:software )?engineering",
      "engineering lead",
      "leiter(?:in)? (?:der )?(?:software)?entwicklung",
      "team ?leiter(?:in)? (?:software)?entwicklung",
      "entwicklungsleiter",
      "\\bcto\\b",
    ],
    searchTerms: ["Engineering Manager", "Head of Engineering"],
  },
  {
    id: "product",
    label: "Product",
    titlePatterns: ["product[ -]+(?:manager|owner)", "head of product", "director,? (?:of )?product\\b", "chief product", "produktmanager", "produktverantwortlich"],
    searchTerms: ["Product Manager", "Product Owner"],
  },
  {
    id: "design",
    label: "Design",
    titlePatterns: [
      "\\bux\\b",
      "\\bui[ /-]*(?:designer|design)",
      "(?:product|visual|graphic|interaction|service|brand|web)[ -]+designer",
      "produktdesign",
      "user experience",
      "design lead",
      "head of design",
    ],
    excludePatterns: NOT_TECH,
    searchTerms: ["Product Designer", "UX Designer"],
  },
];

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const PRESET_FIELDS = new Set(["id", "label", "titlePatterns", "excludePatterns", "searchTerms"]);

function invalid(detail: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Invalid role presets: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, where: string, { empty }: { empty: boolean }): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    throw invalid(`${where} must be a list of non-empty strings`);
  }
  if (!empty && value.length === 0) throw invalid(`${where} must not be empty`);
  return value.map((entry: string) => entry.trim());
}

function patternList(value: unknown, where: string, options: { empty: boolean }): string[] {
  const patterns = stringList(value, where, options);
  for (const pattern of patterns) {
    try {
      new RegExp(pattern);
    } catch {
      throw invalid(`${where} holds "${pattern}", which is not a regular expression`);
    }
  }
  return patterns;
}

/** Role presets from untrusted JSON, for example the user's local configuration. */
export function parseRolePresets(input: unknown): RolePreset[] {
  if (!Array.isArray(input)) throw invalid("expected a list");
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const where = `entry ${index + 1}`;
    if (!isRecord(entry)) throw invalid(`${where} is not an object`);
    for (const field of Object.keys(entry)) if (!PRESET_FIELDS.has(field)) throw invalid(`${where} has the unknown field "${field}"`);
    const { id, label, excludePatterns, searchTerms } = entry;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw invalid(`${where} needs an id of lower case letters, digits and hyphens`);
    if (seen.has(id)) throw invalid(`the id "${id}" is used twice`);
    seen.add(id);
    if (typeof label !== "string" || label.trim() === "") throw invalid(`${where} needs a label`);
    return {
      id,
      label: label.trim(),
      titlePatterns: patternList(entry["titlePatterns"], `${where}: titlePatterns`, { empty: false }),
      ...(excludePatterns === undefined ? {} : { excludePatterns: patternList(excludePatterns, `${where}: excludePatterns`, { empty: true }) }),
      searchTerms: searchTerms === undefined ? [] : stringList(searchTerms, `${where}: searchTerms`, { empty: true }),
    };
  });
}

interface CompiledPreset {
  include: RegExp[];
  exclude: RegExp[];
}

const compiled = new WeakMap<RolePreset, CompiledPreset>();

function compile(preset: RolePreset): CompiledPreset {
  const known = compiled.get(preset);
  if (known) return known;
  try {
    const result = {
      include: preset.titlePatterns.map((pattern) => new RegExp(pattern)),
      exclude: (preset.excludePatterns ?? []).map((pattern) => new RegExp(pattern)),
    };
    compiled.set(preset, result);
    return result;
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", `Role preset "${preset.id}" has a pattern that is not a regular expression: ${String(error)}`);
  }
}

/** The ids of the presets whose role the title names. */
export function matchingRoles(title: string, presets: readonly RolePreset[] = ROLE_PRESETS): string[] {
  const folded = foldText(title);
  return presets
    .filter((preset) => {
      const { include, exclude } = compile(preset);
      return include.some((pattern) => pattern.test(folded)) && !exclude.some((pattern) => pattern.test(folded));
    })
    .map(({ id }) => id);
}

/** Whether the title names a role of any of the presets. */
export function matchesRole(title: string, presets: readonly RolePreset[] = ROLE_PRESETS): boolean {
  return matchingRoles(title, presets).length > 0;
}

/** The presets' search terms, each once. */
export function searchTermsOf(presets: readonly RolePreset[]): string[] {
  return [...new Set(presets.flatMap(({ searchTerms }) => searchTerms))];
}
