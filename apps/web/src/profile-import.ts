import { changeProfile, InvalidProfileError, parseProfile, planFactsExtraction, planProfileExtraction, PROFILE_SCHEMA_VERSION, type AiPdfDocument, type AiTaskSetting, type BulkOperationPlan, type AiProviderId, type AiTaskSettings, type Profile, type ProfileMaster } from "@job-radar/core";
import { aiTaskPlan, capabilitiesOfProvider, type AiTaskPlan } from "./ai-task-settings.js";
import type { Messages } from "./i18n/en.js";
import type { Reviewed } from "./profile-session.js";

/** The lists of facts of a profile, in the order the review shows them. */
export const FACT_LISTS = ["positions", "skills", "languages", "education", "certifications", "contact"] as const satisfies readonly (keyof ProfileMaster)[];
export type FactList = (typeof FACT_LISTS)[number];

/** What the CV import can run with: the provider and model of the CV extraction task, or why it cannot run. */
export type CvExtractionPlan = AiTaskPlan;

/** Whether the CV extraction task, as the user set it up on the AI tasks page, can run now. */
export function cvExtractionPlan(settings: AiTaskSettings, configured: ReadonlySet<AiProviderId>): CvExtractionPlan {
  return aiTaskPlan("cv-extraction", settings, configured);
}

/** The facts as the user confirmed them: the `uncertain` marks of the review are gone. */
export function confirmedMaster(master: ProfileMaster): ProfileMaster {
  const confirmed = (facts: readonly object[]) => facts.map((fact) => Object.fromEntries(Object.entries(fact).filter(([key]) => key !== "uncertain")));
  return Object.fromEntries(FACT_LISTS.map((list) => [list, confirmed(master[list])])) as unknown as ProfileMaster;
}

/** The profile to save after a review, and how many references of role variants to facts the review took out. */
export interface ReviewedProfile {
  profile: Profile;
  droppedReferences: number;
}

/**
 * The profile that results from a confirmed review. Without a stored profile it is a new one with `newId`. With one, it
 * keeps the stored `profileId` and its variants and replaces the facts: a variant never holds facts, so a reference to
 * a fact the review removed or that the new CV does not have is dropped. Keeping the id means the store never sees a
 * profile with another id, which it would replace without asking. Throws `INVALID_PROFILE` for a fact the profile
 * format does not accept; the message names the field, not its value.
 */
export function profileFromReview(stored: Profile | undefined, master: ProfileMaster, newId: string): ReviewedProfile {
  const facts = confirmedMaster(master);
  if (!stored) {
    return { profile: parseProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, profileId: newId, profileVersion: 1, master: facts, variants: [] }), droppedReferences: 0 };
  }
  const ids = new Set(FACT_LISTS.flatMap((list) => facts[list].map(({ id }) => id)));
  let droppedReferences = 0;
  const variants = stored.variants.map((variant) => {
    const factIds = variant.factIds.filter((id) => ids.has(id));
    droppedReferences += variant.factIds.length - factIds.length;
    return { ...variant, factIds };
  });
  return { profile: parseProfile({ ...stored, master: facts, variants }), droppedReferences };
}

/** Whether the provider of the CV extraction task, as it is set up, can read a PDF: the PDF option is offered only then. */
export function cvPdfAllowed(plan: CvExtractionPlan): boolean {
  return plan.ready && capabilitiesOfProvider(plan.provider).pdfInput;
}

/** The largest CV file the page sends. Providers accept more, but a CV is a few hundred kilobytes. */
export const MAX_CV_PDF_BYTES = 10 * 1024 * 1024;

/** Why a chosen file is not sent; `empty` is a file without content. */
export type CvFileProblem = "not-pdf" | "too-large" | "empty";

const PDF_MAGIC = "%PDF-";

/** What is known about a chosen file before it is read: a PDF by media type or by name, and not too large. */
export function cvFileProblem(file: { name: string; type: string; size: number }): CvFileProblem | undefined {
  // Some systems report a PDF with another type; the bytes are checked after reading.
  const pdfTypes = ["application/pdf", "application/x-pdf", "application/octet-stream", ""];
  if (!(pdfTypes.includes(file.type) && (file.type.endsWith("pdf") || /\.pdf$/i.test(file.name)))) return "not-pdf";
  if (file.size === 0) return "empty";
  return file.size > MAX_CV_PDF_BYTES ? "too-large" : undefined;
}

/** The standard base64 of bytes, built in pieces so that a large file does not overflow the argument limit. */
function base64Of(bytes: Uint8Array): string {
  const piece = 0x8000;
  let binary = "";
  for (let at = 0; at < bytes.length; at += piece) binary += String.fromCharCode(...bytes.subarray(at, at + piece));
  return btoa(binary);
}

/**
 * The chosen file as a document for the provider, or why it is not one. The check by type, name and size comes first;
 * after reading, the bytes must start like a PDF, so that a renamed text or image file is rejected as well. Nothing is
 * sent here.
 */
export async function readCvPdf(file: File): Promise<{ document: AiPdfDocument } | { problem: CvFileProblem }> {
  const problem = cvFileProblem(file);
  if (problem) return { problem };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, PDF_MAGIC.length)) !== PDF_MAGIC) return { problem: "not-pdf" };
  return { document: { mediaType: "application/pdf", base64: base64Of(bytes) } };
}

/**
 * The stored profile with the confirmed new facts added to its master part and the version raised. Existing facts, role
 * variants and ids stay as they are; the profile parser rejects an id that is already in use (`INVALID_PROFILE`).
 */
export function profileWithAddedFacts(stored: Profile, added: ProfileMaster): Profile {
  const facts = confirmedMaster(added);
  const master = Object.fromEntries(FACT_LISTS.map((list) => [list, [...stored.master[list], ...facts[list]]])) as unknown as ProfileMaster;
  return changeProfile(stored, { master });
}

/** How many facts a master part holds in all lists. */
export function factCount(master: ProfileMaster): number {
  return FACT_LISTS.reduce((sum, list) => sum + master[list].length, 0);
}

/** What is sent for the extraction, as the page has it: a pasted CV, a chosen PDF or the free text of new facts. */
export type ExtractionInput = { kind: "text"; text: string } | { kind: "pdf"; document: AiPdfDocument } | { kind: "facts"; text: string };

/**
 * The cost guard's plan for the one call of the extraction, with the setting of the CV extraction task (also used for
 * the free text of new facts). The page asks the user first when the plan needs confirmation. An input the core
 * refuses (empty text) yields no plan, as the page does not offer the press then.
 */
export function extractionCostPlan(setting: AiTaskSetting, input: ExtractionInput, uiLanguage: string): BulkOperationPlan | undefined {
  try {
    if (input.kind === "facts") return planFactsExtraction(setting, { text: input.text, uiLanguage });
    return planProfileExtraction(setting, input.kind === "pdf" ? { document: input.document, uiLanguage } : { cvText: input.text, uiLanguage });
  } catch {
    return undefined;
  }
}

/** The key of the field that names a fact in a message about it; contact details are not named. */
const NAME_KEYS: Partial<Record<FactList, string>> = { positions: "title", skills: "name", languages: "name", education: "degree", certifications: "name" };

type ProfileText = Messages["setup"]["dialog"]["profile"];

/** A field's label without the hint in brackets ("Start (YYYY-MM)" is "Start"). */
const plainLabel = (label: string) => label.replace(/\s*\(.*\)\s*$/, "");

/**
 * The message for a profile that the format check refused, in the language of `text`. A problem in one of the reviewed
 * facts names the list, the number of the entry, its name and the field; the rule is worded in the UI language. A
 * problem the review cannot place, or an error that is none of the profile check, gets the English message of the
 * core, marked as such.
 */
export function profileProblemText(error: unknown, facts: Reviewed, text: ProfileText): string {
  const problems = text.problems;
  if (!(error instanceof InvalidProfileError)) return problems.other(error instanceof Error ? error.message : String(error));
  const { problem } = error;
  const at = /^master\.([a-z]+)\[(\d+)\]$/.exec(problem.where);
  const list = FACT_LISTS.find((candidate) => candidate === at?.[1]);
  if (!at || !list) return problems.other(error.message);
  const entry = Number(at[2]);
  const nameKey = NAME_KEYS[list];
  const named = nameKey === undefined ? undefined : facts[list][entry]?.[nameKey];
  const field = problem.field === undefined ? undefined : (text.fields[list] as Record<string, string>)[problem.field];
  const place = problems.place(text.lists[list], entry + 1, typeof named === "string" && named.trim() !== "" ? named.trim() : undefined, field === undefined ? undefined : plainLabel(field));
  const rule = (() => {
    switch (problem.rule) {
      case "text":
        return problems.text;
      case "month":
        return problems.month;
      case "level":
        return problems.level;
      case "number":
        return problems.number(problem.min, problem.max, problem.integer);
      case "end-before-start":
        return problems.endBeforeStart;
      case "fact-id-twice":
        return problems.factIdTwice;
      default:
        return problems.unexpected;
    }
  })();
  return `${place}: ${rule}`;
}
