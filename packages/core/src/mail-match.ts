import { type Application, type ApplicationEventKind, MAX_EXCERPT_CHARS, parseApplication } from "./applications.js";
import { withEventAdded } from "./application-timeline.js";
import { normalizeCompany, namesCompany } from "./company-identity.js";
import { isDay } from "./day.js";
import { JobRadarError } from "./errors.js";
import { redactMail } from "./mail-redaction.js";
import type { MailClass } from "./prompts/mail-classification.js";
import { foldText } from "./text.js";

/** What a mail names about the application it belongs to; both parts are optional because a mail may name neither. */
export interface MailSubject {
  company?: string | undefined;
  role?: string | undefined;
}

/** One application proposed for a mail. */
export interface ApplicationProposal {
  application: Application;
  /** 0 (exclusive) to 1: how well company and title agree. Only for ordering and display; a proposal is never taken without the user. */
  score: number;
  /** How well the company agrees, 0 to 1; undefined when the mail names none. */
  companyScore?: number;
  /** How well the title agrees, 0 to 1; undefined when the mail names none. */
  titleScore?: number;
}

/** A company is plausible from this similarity on: a one-letter slip in a name of ten letters, or a name that is part of the other. */
const COMPANY_PLAUSIBLE = 0.75;
/** A title alone (the mail names no company) must agree this well. */
const TITLE_PLAUSIBLE = 0.6;
/** Weight of the company in the score when the mail names both; the title tells apart several applications at one company. */
const COMPANY_WEIGHT = 0.7;

/** The edit distance with insertions, deletions, substitutions and swaps of neighbours (optimal string alignment). */
function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  const cell = (i: number, j: number): number => rows[i]?.[j] ?? 0;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(cell(i - 1, j) + 1, cell(i, j - 1) + 1, cell(i - 1, j - 1) + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, cell(i - 2, j - 2) + 1);
      (rows[i] as number[])[j] = best;
    }
  }
  return cell(a.length, b.length);
}

/** 1 for equal strings, falling with the edit distance relative to the longer one. */
function closeness(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 0 : 1 - editDistance(a, b) / longest;
}

/** A name that is part of the other (at least four letters) counts as a likely short form: "Brightloom" for "Brightloom Example". */
const MIN_SHORT_FORM = 4;
const SHORT_FORM_SCORE = 0.85;

function companyScore(mail: string, application: string): number {
  const named = normalizeCompany(mail);
  const kept = normalizeCompany(application);
  if (named === "" || kept === "") return 0;
  if (named === kept) return 1;
  const [short, long] = named.length <= kept.length ? [named, kept] : [kept, named];
  const shortForm = short.length >= MIN_SHORT_FORM && long.startsWith(short) ? SHORT_FORM_SCORE : 0;
  return Math.max(closeness(named, kept), shortForm);
}

const titleWords = (title: string): string[] => foldText(title).split(/[^a-z0-9]+/).filter((word) => word !== "");

/** Dice coefficient of the words of two titles; a word with a one-letter slip counts as half a match, so that "Enginer" still finds "Engineer". */
function titleScore(mail: string, application: string): number {
  const a = titleWords(mail);
  const b = titleWords(application);
  if (a.length === 0 || b.length === 0) return 0;
  const free = [...b];
  let shared = 0;
  for (const word of a) {
    const exact = free.indexOf(word);
    if (exact >= 0) {
      free.splice(exact, 1);
      shared += 1;
      continue;
    }
    const near = free.findIndex((other) => word.length >= 5 && closeness(word, other) >= 0.8);
    if (near >= 0) {
      free.splice(near, 1);
      shared += 0.5;
    }
  }
  return (2 * shared) / (a.length + b.length);
}

/**
 * The applications that could be the one a mail is about, best first, from the company and role the mail names. Pure
 * and deterministic: no AI. The company counts for 70 % when the mail names both (case, legal forms and accents are
 * ignored, a one-letter slip or swap and a short form of the name still match); the title tells apart several
 * applications at one company. A company that is not plausible rules an application out whatever its title; a mail
 * that names no company is matched on its title alone, which then must agree closely. A mail that names neither, or a
 * company that is a placeholder such as "Confidential", proposes nothing, and so does a log without a plausible match:
 * the list is empty and the user picks by hand. Equal scores put the newer application first.
 */
export function rankApplicationsForMail(applications: readonly Application[], subject: MailSubject): ApplicationProposal[] {
  const company = subject.company !== undefined && namesCompany(subject.company) ? subject.company : undefined;
  const role = subject.role !== undefined && titleWords(subject.role).length > 0 ? subject.role : undefined;
  if (company === undefined && role === undefined) return [];
  const proposals: ApplicationProposal[] = [];
  for (const application of applications) {
    const companyAgreement = company === undefined ? undefined : companyScore(company, application.snapshot.company);
    const titleAgreement = role === undefined ? undefined : titleScore(role, application.snapshot.title);
    if (companyAgreement !== undefined && companyAgreement < COMPANY_PLAUSIBLE) continue;
    if (companyAgreement === undefined && (titleAgreement ?? 0) < TITLE_PLAUSIBLE) continue;
    const score = companyAgreement === undefined ? (titleAgreement ?? 0) : titleAgreement === undefined ? companyAgreement : COMPANY_WEIGHT * companyAgreement + (1 - COMPANY_WEIGHT) * titleAgreement;
    proposals.push({ application, score, ...(companyAgreement === undefined ? {} : { companyScore: companyAgreement }), ...(titleAgreement === undefined ? {} : { titleScore: titleAgreement }) });
  }
  // Equal scores: the newer application first; Array.prototype.sort is stable, so the rest keeps the order the caller passed.
  return proposals.sort((a, b) => b.score - a.score || (a.application.appliedOn < b.application.appliedOn ? 1 : a.application.appliedOn > b.application.appliedOn ? -1 : 0));
}

/**
 * The status a mail class stands for: acknowledgement, invitation and rejection set the matching status. A question or
 * another mail sets none (undefined) and is stored as a note. An offer is no mail class: the user enters it by hand.
 */
export function statusForMailClass(mailClass: MailClass): ApplicationEventKind | undefined {
  switch (mailClass) {
    case "acknowledgement":
      return "acknowledged";
    case "invitation":
      return "invitation";
    case "rejection":
      return "rejection";
    case "question":
    case "other":
      return undefined;
  }
}

/** What the user confirmed about a mail. */
export interface MailRecord {
  /** `YYYY-MM-DD`; the day of the mail. */
  on: string;
  /** The status the mail sets; undefined stores the mail as a note only. */
  status: ApplicationEventKind | undefined;
  /** The passage the user picked; blank for none. Redacted once more and at most `MAX_EXCERPT_CHARS` long. */
  excerpt: string;
  /** What starts the line of a note ("Mail, question"), written in the language of the page. */
  noteLabel: string;
}

/**
 * The application with a confirmed mail recorded: an event of the chosen status with the day and the excerpt, or, with
 * no status, a line in the notes (`YYYY-MM-DD · label: excerpt`). Nothing else of the mail takes part, so nothing else
 * can be stored or exported. The excerpt is run through `redactMail` first. Throws `INVALID_APPLICATION` for an
 * excerpt over `MAX_EXCERPT_CHARS`, a day that does not exist or a status event before the application, and returns a
 * new value: the argument is not changed.
 */
export function withMailRecorded(application: Application, { on, status, excerpt, noteLabel }: MailRecord): Application {
  const kept = redactMail(excerpt.trim()).text.trim();
  if (kept.length > MAX_EXCERPT_CHARS) throw new JobRadarError("INVALID_APPLICATION", `Invalid application event: the excerpt is longer than ${MAX_EXCERPT_CHARS} characters`);
  if (status !== undefined) return withEventAdded(application, { kind: status, on, ...(kept === "" ? {} : { excerpt: kept }) });
  if (!isDay(on)) throw new JobRadarError("INVALID_APPLICATION", "Invalid application event: expected a day as YYYY-MM-DD");
  const line = `${on} · ${noteLabel}${kept === "" ? "" : `: ${kept}`}`;
  return parseApplication({ ...application, notes: application.notes.trim() === "" ? line : `${application.notes.replace(/\s+$/, "")}\n${line}` });
}
