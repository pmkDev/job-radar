import type { JobSummary } from "./posting.js";
import { foldText } from "./text.js";

/** Legal forms that end a company name and do not tell two companies apart. */
const LEGAL_FORMS = new Set([
  "gmbh", "mbh", "ag", "se", "kg", "ohg", "ug", "co", "inc", "ltd", "limited", "llc", "plc", "corp", "corporation",
  "bv", "nv", "sa", "sas", "sarl", "srl", "spa", "oy", "ab", "as", "aps", "group", "holding",
]);

/** Names (folded, words joined by spaces) that boards put where the employer is hidden; they name no company. */
const PLACEHOLDER_NAMES = new Set([
  "confidential", "company confidential", "confidential company", "anonymous", "anonymous company", "unknown",
  "unknown company", "undisclosed", "undisclosed company", "not disclosed", "not specified", "n a", "na", "none", "tbd",
]);

const words = (text: string): string[] => foldText(text).split(/[^a-z0-9]+/).filter((word) => word !== "");

/** The company without legal forms, case, accents and punctuation; "" when nothing is left. */
export function normalizeCompany(company: string): string {
  const parts = words(company);
  while (parts.length > 0 && LEGAL_FORMS.has(parts[parts.length - 1] ?? "")) parts.pop();
  return parts.join("");
}

/** True when the name says nothing about who the employer is. */
function isPlaceholder(company: string): boolean {
  const spelled = words(company);
  while (spelled.length > 0 && LEGAL_FORMS.has(spelled[spelled.length - 1] ?? "")) spelled.pop();
  return PLACEHOLDER_NAMES.has(spelled.join(" "));
}

/** Whether `company` names a company: it is not empty, not only a legal form and not a placeholder such as "Confidential". */
export function namesCompany(company: string): boolean {
  return normalizeCompany(company) !== "" && !isPlaceholder(company);
}

/**
 * One stable identity for the company behind a posting, the same for every spelling of its name
 * (case, legal-form suffix, punctuation, diacritics) and for every source that lists it, so that
 * history, research results and the cache can key on it. A name that is empty, only a legal form
 * or a placeholder such as "Confidential" names no company; the identity then falls back to the
 * board system and the board slug, and to the posting itself when it has no board either.
 *
 * The result is an opaque string: compare it, key on it, do not parse it. It is pure and
 * deterministic.
 */
export function companyIdentity(posting: Pick<JobSummary, "id" | "source" | "company" | "board">): string {
  const name = normalizeCompany(posting.company);
  if (name !== "" && !isPlaceholder(posting.company)) return `name:${name}`;
  const board = foldText(posting.board ?? "").trim();
  if (board !== "") return `board:${encodeURIComponent(posting.source)}:${encodeURIComponent(board)}`;
  return `posting:${encodeURIComponent(posting.id)}`;
}
