import { JobRadarError } from "./errors.js";
import { foldText, mentionsAny } from "./text.js";

/**
 * Words and phrases that mean the same skill, in English and German. Terms are compared as whole words,
 * ignoring case and accents, so write them as people write them ("K8s", "Teamleiter"). A group holds
 * generic skill vocabulary only.
 */
export interface SkillSynonymGroup {
  /** Lower case letters, digits and hyphens. */
  id: string;
  /** At least two terms that stand for the same skill. */
  terms: readonly string[];
}

/** The skill and synonym list the repository ships: common technical and professional skills, generic vocabulary only. */
const SHIPPED_SYNONYMS: readonly SkillSynonymGroup[] = [
  { id: "kubernetes", terms: ["Kubernetes", "K8s", "kube"] },
  { id: "javascript", terms: ["JavaScript", "JS", "ECMAScript"] },
  { id: "typescript", terms: ["TypeScript", "TS"] },
  { id: "nodejs", terms: ["Node.js", "NodeJS"] },
  { id: "golang", terms: ["Golang", "Go language"] },
  { id: "csharp", terms: ["C#", "C Sharp", "CSharp"] },
  { id: "postgres", terms: ["PostgreSQL", "Postgres"] },
  { id: "elasticsearch", terms: ["Elasticsearch", "Elastic Search", "ELK"] },
  { id: "machine-learning", terms: ["Machine Learning", "ML", "Maschinelles Lernen"] },
  { id: "artificial-intelligence", terms: ["Artificial Intelligence", "AI", "Künstliche Intelligenz", "KI"] },
  { id: "continuous-integration", terms: ["CI/CD", "CI-CD", "Continuous Integration", "Continuous Delivery", "Continuous Deployment", "Kontinuierliche Integration"] },
  { id: "infrastructure-as-code", terms: ["Infrastructure as Code", "IaC", "Infrastruktur als Code"] },
  { id: "amazon-web-services", terms: ["AWS", "Amazon Web Services"] },
  { id: "google-cloud", terms: ["GCP", "Google Cloud", "Google Cloud Platform"] },
  { id: "microsoft-azure", terms: ["Azure", "Microsoft Azure"] },
  { id: "rest-api", terms: ["REST API", "RESTful", "REST Schnittstelle", "REST-Schnittstelle", "Web API"] },
  { id: "test-automation", terms: ["Test Automation", "Automated Testing", "Testautomatisierung", "Automatisierte Tests"] },
  { id: "unit-testing", terms: ["Unit Testing", "Unit Tests", "Unit-Tests", "Unittests", "Modultests"] },
  { id: "code-review", terms: ["Code Review", "Code Reviews", "Peer Review", "Codereview"] },
  { id: "agile", terms: ["Agile", "Agile Methods", "Agile Methoden", "Agile Entwicklung"] },
  { id: "microservices", terms: ["Microservices", "Micro-Services", "Mikroservices", "Service-Oriented Architecture"] },
  { id: "software-architecture", terms: ["Software Architecture", "Softwarearchitektur", "System Design", "Systemdesign"] },
  { id: "people-management", terms: ["People Management", "Team Lead", "Team Leadership", "Teamleitung", "Teamleiter", "Teamleiterin", "Teamführung", "Personalführung", "Mitarbeiterführung", "Führungserfahrung"] },
  { id: "project-management", terms: ["Project Management", "Projektmanagement", "Projektleitung"] },
  { id: "stakeholder-management", terms: ["Stakeholder Management", "Stakeholdermanagement", "Stakeholder-Management"] },
  { id: "mentoring", terms: ["Mentoring", "Coaching", "Mentoren", "Mentorship"] },
  { id: "communication", terms: ["Communication Skills", "Communication", "Kommunikationsstärke", "Kommunikationsfähigkeit"] },
  { id: "teamwork", terms: ["Teamwork", "Teamarbeit", "Teamfähigkeit", "Team Player", "Teamplayer"] },
  { id: "data-analysis", terms: ["Data Analysis", "Datenanalyse", "Data Analytics", "Analytics"] },
  { id: "data-visualization", terms: ["Data Visualization", "Datenvisualisierung", "Dashboards"] },
  { id: "database", terms: ["Database", "Databases", "Datenbank", "Datenbanken", "DBMS"] },
  { id: "english", terms: ["English", "Englisch", "Englischkenntnisse"] },
  { id: "german", terms: ["German", "Deutsch", "Deutschkenntnisse"] },
];

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const GROUP_FIELDS = new Set(["id", "terms"]);

function invalid(detail: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `Invalid skill synonyms: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A skill and synonym list from untrusted JSON, for example the user's local configuration. Fails with `INVALID_CONFIG`
 * for an entry that is not an object, has an unknown field, a bad or repeated id, fewer than two terms, an empty term,
 * or a term that another entry (or the same entry) already holds.
 */
export function parseSkillSynonyms(input: unknown): SkillSynonymGroup[] {
  if (!Array.isArray(input)) throw invalid("expected a list");
  const ids = new Set<string>();
  const termOwner = new Map<string, string>();
  return input.map((entry, index) => {
    const where = `entry ${index + 1}`;
    if (!isRecord(entry)) throw invalid(`${where} is not an object`);
    for (const field of Object.keys(entry)) if (!GROUP_FIELDS.has(field)) throw invalid(`${where} has the unknown field "${field}"`);
    const { id, terms } = entry;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) throw invalid(`${where} needs an id of lower case letters, digits and hyphens`);
    if (ids.has(id)) throw invalid(`the id "${id}" is used twice`);
    ids.add(id);
    if (!Array.isArray(terms) || terms.some((term) => typeof term !== "string" || term.trim() === "")) throw invalid(`${where} ("${id}"): terms must be a list of non-empty strings`);
    const trimmed = terms.map((term: string) => term.trim());
    if (trimmed.length < 2) throw invalid(`${where} ("${id}") needs at least two terms`);
    for (const term of trimmed) {
      const key = foldText(term).replace(/\s+/g, " ");
      const owner = termOwner.get(key);
      if (owner !== undefined) throw invalid(owner === id ? `"${term}" is listed twice in "${id}"` : `"${term}" is in both "${owner}" and "${id}"`);
      termOwner.set(key, id);
    }
    return { id, terms: trimmed };
  });
}

/** The skill and synonym list the repository ships, validated when the module loads. */
export const SKILL_SYNONYMS: readonly SkillSynonymGroup[] = parseSkillSynonyms(SHIPPED_SYNONYMS);

/** Runs of whitespace and line breaks as one space, so that a phrase compares equal across a line break. */
function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Whether the quote supports the claim by wording alone: the claim as a whole occurs in the quote, or every skill the
 * claim names (a listed term, as a whole word) is named in the quote by that term or one of its synonyms. A claim that
 * names no listed skill and does not occur in the quote is undecided, and so is one that names a listed skill the quote
 * does not. Words of the claim that are not on the list are not weighed. The comparison ignores case, accents and
 * line breaks.
 */
export function quoteSupportsClaim(claimText: string, quoteText: string, groups: readonly SkillSynonymGroup[] = SKILL_SYNONYMS): boolean {
  const claim = squash(claimText);
  const quote = squash(quoteText);
  if (claim === "" || quote === "") return false;
  if (mentionsAny(quote, [claim])) return true;
  const named = groups.filter(({ terms }) => mentionsAny(claim, terms));
  return named.length > 0 && named.every(({ terms }) => mentionsAny(quote, terms));
}

/**
 * The listed skills the claim names that the text does not name (by the term or a synonym): the ids of their groups.
 * Empty when the claim names no listed skill, or the text names every one of them. A claim that names a skill the text
 * lacks is contradicted by the text on that point, which `quoteSupportsClaim` alone leaves undecided.
 */
export function unnamedSkills(claimText: string, text: string, groups: readonly SkillSynonymGroup[] = SKILL_SYNONYMS): string[] {
  const claim = squash(claimText);
  const named = squash(text);
  return groups.filter(({ terms }) => mentionsAny(claim, terms) && !mentionsAny(named, terms)).map(({ id }) => id);
}
