import { JobRadarError, type CompanyRef } from "@job-radar/core";
import { defaultPlugins } from "./plugins.js";

/** A company on a board system, as it appears in the starter list and in a local company file. */
export interface CompanyEntry extends CompanyRef {
  /** The id of a board plugin. */
  system: string;
}

/** Letters, digits, dots, underscores and hyphens, starting with a letter or digit. */
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/**
 * Slugs a board system cannot use, by system id. A slug the shared pattern accepts can still be
 * unusable on one board: Recruitee puts it into a host name, which takes no dots or underscores.
 */
/** A Recruitee slug is a host name label: letters, digits and inner hyphens, at most 63 characters. */
const RECRUITEE_SLUG = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const BOARD_SLUG_RULES: Readonly<Record<string, { label: string; pattern: RegExp; allowed: string }>> = {
  recruitee: { label: "Recruitee", pattern: RECRUITEE_SLUG, allowed: 'letters, digits and inner "-", at most 63 characters, no "." or "_"' },
};
const FIELDS = new Set(["system", "slug", "name"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", message);
}

function parseEntry(value: unknown, path: string, systems: ReadonlySet<string>): CompanyEntry {
  if (!isRecord(value)) throw invalid(`${path}: must be an object`);
  for (const field of Object.keys(value)) {
    if (!FIELDS.has(field)) throw invalid(`${path}: unexpected field "${field}"`);
  }
  const { system, slug, name } = value;
  if (typeof system !== "string" || !systems.has(system)) {
    throw invalid(`${path}: unknown system ${JSON.stringify(system)}; known systems: ${[...systems].join(", ")}`);
  }
  if (typeof slug !== "string") throw invalid(`${path}: slug must be text`);
  if (!SLUG.test(slug)) throw invalid(`${path}: invalid slug ${JSON.stringify(slug)}`);
  const rule = BOARD_SLUG_RULES[system];
  if (rule && !rule.pattern.test(slug)) {
    const who = typeof name === "string" && name !== "" ? `${name} (${JSON.stringify(slug)})` : JSON.stringify(slug);
    throw invalid(`${path}: invalid slug for ${who} on ${rule.label}: ${rule.allowed}`);
  }
  if (name !== undefined && typeof name !== "string") throw invalid(`${path}: name must be text`);
  return { system, slug, ...(name === undefined ? {} : { name }) };
}

/** The ids of the board systems that have a plugin. */
export function boardSystems(): string[] {
  return defaultPlugins.filter(({ kind }) => kind === "board").map(({ id }) => id);
}

/**
 * Checks a company list read from JSON: a list of `{ system, slug, name? }` where `system` is a
 * board system with a plugin, the slug is plain and no company appears twice. Throws
 * `INVALID_CONFIG` naming the first offending entry.
 */
export function parseCompanyList(value: unknown): CompanyEntry[] {
  if (!Array.isArray(value)) throw invalid("The company list must be a list");
  const known = new Set(boardSystems());
  const firstSeen = new Map<string, number>();
  return value.map((item: unknown, index) => {
    const entry = parseEntry(item, `companies[${index}]`, known);
    const key = `${entry.system}\u0000${entry.slug}`;
    const first = firstSeen.get(key);
    if (first !== undefined) {
      throw invalid(`companies[${index}]: duplicate of companies[${first}] (${entry.system} ${JSON.stringify(entry.slug)})`);
    }
    firstSeen.set(key, index);
    return entry;
  });
}
