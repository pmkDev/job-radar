import { JobRadarError, type FoundBoard } from "@job-radar/core";
import { parseCompanyList, type CompanyEntry } from "@job-radar/sources";

/** What an import changed: the new list, how many companies it added and how many were already on the list. */
export interface ImportResult {
  list: readonly CompanyEntry[];
  added: number;
  skipped: number;
}

/** Whether `list` has the company with this slug on this board system. */
export function hasCompany(list: readonly CompanyEntry[], system: string, slug: string): boolean {
  return list.some((entry) => entry.system === system && entry.slug === slug);
}

/**
 * `list` with `entry` added at the end; the very same list when the company is already on it. Throws `INVALID_CONFIG`
 * for a system without a plugin or a slug the board system cannot use.
 */
export function addCompany(list: readonly CompanyEntry[], entry: CompanyEntry): readonly CompanyEntry[] {
  const [valid] = parseCompanyList([pick(entry)]);
  if (!valid || hasCompany(list, valid.system, valid.slug)) return list;
  return [...list, valid];
}

/** `list` without the company; the very same list when it is not on it. */
export function removeCompany(list: readonly CompanyEntry[], system: string, slug: string): readonly CompanyEntry[] {
  const kept = list.filter((entry) => entry.system !== system || entry.slug !== slug);
  return kept.length === list.length ? list : kept;
}

/** The company list entry for a board that a company search found; its name is kept when it says more than the slug. */
export function companyOfBoard({ system, slug, name }: FoundBoard): CompanyEntry {
  return { system, slug, ...(name === slug ? {} : { name }) };
}

/**
 * The fields of a company list entry. This allowlist is the only way a field reaches a file, so that nothing else an
 * object may carry (a key, a note) is ever written.
 */
function pick({ system, slug, name }: CompanyEntry): CompanyEntry {
  return { system, slug, ...(name === undefined ? {} : { name }) };
}

/** The company list as JSON in the schema of the CLI's `companies.json`: a list of `{ system, slug, name? }`. Holds no other field. */
export function exportCompanies(list: readonly CompanyEntry[]): string {
  return `${JSON.stringify(list.map(pick), null, 2)}\n`;
}

/**
 * Reads a company list from the text of a file in the schema of `companies.json` and adds its companies to `current`.
 * Companies already on the list keep their entry. Throws `INVALID_CONFIG` for text that is not JSON or not a valid
 * list; the list is then unchanged.
 */
export function importCompanies(current: readonly CompanyEntry[], text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new JobRadarError("INVALID_CONFIG", "The file is not valid JSON");
  }
  const entries = parseCompanyList(parsed);
  let list: readonly CompanyEntry[] = current;
  let added = 0;
  for (const entry of entries) {
    const next = addCompany(list, entry);
    if (next.length > list.length) added += 1;
    list = next;
  }
  return { list, added, skipped: entries.length - added };
}
