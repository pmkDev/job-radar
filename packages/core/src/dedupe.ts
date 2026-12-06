import type { SourcePlugin } from "./plugin.js";
import type { JobSummary } from "./posting.js";
import { foldText } from "./text.js";

/** Legal forms that end a company name and do not tell two companies apart. */
const LEGAL_FORMS = new Set([
  "gmbh", "mbh", "ag", "se", "kg", "ohg", "ug", "co", "inc", "ltd", "limited", "llc", "plc", "corp", "corporation",
  "bv", "nv", "sa", "sas", "sarl", "srl", "spa", "oy", "ab", "as", "aps", "group", "holding",
]);

/** "(m/w/d)", "(f/m/x)", "m/w/d", "(all genders)", "(gn)" and a lone "(m)": markers, not part of the title. */
const GENDER_SUFFIX =
  /\(\s*(?:[mwfdx*]\s*\/\s*)+(?:[mwfdx*]|divers|diverse|non-binary)\s*\)|\(\s*(?:all genders?|alle geschlechter|gn\*?|[mwfd])\s*\)|(?<![a-z0-9])[mwf]\s*\/\s*[mwf]\s*\/\s*[dx*](?![a-z0-9])/g;

/** The same city under its German or local name, by the folded name. The value is the English name. */
const CITY_ALIASES: Readonly<Record<string, string>> = {
  munchen: "munich",
  muenchen: "munich",
  koln: "cologne",
  koeln: "cologne",
  wien: "vienna",
  zuerich: "zurich",
  genf: "geneva",
  geneve: "geneva",
  nurnberg: "nuremberg",
  nuernberg: "nuremberg",
  hannover: "hanover",
  duesseldorf: "dusseldorf",
  "frankfurt am main": "frankfurt",
  berne: "bern",
  praha: "prague",
  bruxelles: "brussels",
  brussel: "brussels",
  milano: "milan",
  roma: "rome",
  lisboa: "lisbon",
  warszawa: "warsaw",
  kobenhavn: "copenhagen",
  koebenhavn: "copenhagen",
};

/** "Entwickler*in", "Entwickler:in", "Entwickler/in", "Entwickler_in" and "Entwickler(in)": the same word in the inclusive form. */
const INCLUSIVE_SUFFIX = /[*:_/]-?in(?:nen)?(?![a-z0-9])|\(in(?:nen)?\)/g;

const words = (text: string): string[] => foldText(text).split(/[^a-z0-9]+/).filter((word) => word !== "");

/** The company without legal forms, case, accents and punctuation; "" when nothing is left. */
function normalizeCompany(company: string): string {
  const parts = words(company);
  while (parts.length > 0 && LEGAL_FORMS.has(parts[parts.length - 1] ?? "")) parts.pop();
  return parts.join("");
}

/** The title without gender markers, case, accents and punctuation; "" when nothing is left. */
function normalizeTitle(title: string): string {
  const spelled = foldText(title)
    .replace(/c\+\+/g, "cplusplus")
    .replace(/c#/g, "csharp")
    .replace(/\.net(?![a-z0-9])/g, "dotnet");
  return words(spelled.replace(GENDER_SUFFIX, " ").replace(INCLUSIVE_SUFFIX, "")).join(" ");
}

/** The first location up to its first comma, bracket or dash, with city aliases resolved. */
function normalizePlace(locations: readonly string[]): string {
  const first = foldText(locations[0] ?? "").split(/[,;|/(]| - /)[0]?.trim() ?? "";
  return words(CITY_ALIASES[first] ?? first).join("");
}

/** True for a job whose company and title leave something to compare. */
function hasIdentity(company: string, title: string): boolean {
  return company !== "" && title !== "";
}

/**
 * Removes jobs that another source lists as well, and returns the rest in their original order.
 * Two jobs are the same when company, title and first location are the same after normalizing
 * (legal forms, gender markers, accents and city aliases). The source that lists a job first wins,
 * with boards ranked before aggregators. A remote job from an aggregator also counts as a
 * duplicate of a board job with the same company and title, because its location is a region
 * rather than a city. Jobs of one source never remove each other: two equal openings there are
 * real, and marks hang on their ids; only a repeated id is dropped.
 *
 * A source missing in `kinds` counts as a board.
 */
export function dedupeJobs(
  jobs: readonly JobSummary[],
  kinds: Readonly<Record<string, SourcePlugin["kind"]>>,
): JobSummary[] {
  const isBoard = (job: JobSummary) => (kinds[job.source] ?? "board") === "board";
  const order = jobs.map((job, index) => ({ job, index })).sort((a, b) => Number(!isBoard(a.job)) - Number(!isBoard(b.job)) || a.index - b.index);
  const sourceOfKey = new Map<string, string>();
  const boardTitles = new Set<string>();
  const ids = new Set<string>();
  const kept = new Set<number>();
  for (const { job, index } of order) {
    const company = normalizeCompany(job.company);
    const title = normalizeTitle(job.title);
    const companyTitle = `${company}|${title}`;
    const key = `${companyTitle}|${normalizePlace(job.locations)}`;
    if (ids.has(job.id)) continue;
    if (hasIdentity(company, title)) {
      const owner = sourceOfKey.get(key);
      if (owner !== undefined && owner !== job.source) continue;
      if (!isBoard(job) && job.remote && boardTitles.has(companyTitle)) continue;
      sourceOfKey.set(key, owner ?? job.source);
      if (isBoard(job)) boardTitles.add(companyTitle);
    }
    ids.add(job.id);
    kept.add(index);
  }
  return jobs.filter((_job, index) => kept.has(index));
}
