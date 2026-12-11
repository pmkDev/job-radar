import { changeProfile, parseProfile, PROFILE_SCHEMA_VERSION, type AiPdfDocument, type AiProviderId, type AiTaskSettings, type Profile, type ProfileMaster } from "@job-radar/core";
import { aiChoiceProblem, capabilitiesOfProvider } from "./ai-task-settings.js";

/** The lists of facts of a profile, in the order the review shows them. */
export const FACT_LISTS = ["positions", "skills", "languages", "education", "certifications", "contact"] as const satisfies readonly (keyof ProfileMaster)[];
export type FactList = (typeof FACT_LISTS)[number];

/** What the CV import can run with: the provider and model of the CV extraction task, or why it cannot run. */
export type CvExtractionPlan =
  | { ready: true; provider: Exclude<AiProviderId, "browser">; model: string }
  | { ready: false; reason: "off" | "not-set-up" | "missing-capability" };

/** Whether the CV extraction task, as the user set it up on the AI tasks page, can run now. */
export function cvExtractionPlan(settings: AiTaskSettings, configured: ReadonlySet<AiProviderId>): CvExtractionPlan {
  const { enabled, provider, model } = settings["cv-extraction"];
  if (!enabled) return { ready: false, reason: "off" };
  const problem = aiChoiceProblem("cv-extraction", provider, configured);
  if (problem) return { ready: false, reason: problem.reason };
  // The browser model only embeds; it is already excluded by the capability check above.
  return provider === "browser" ? { ready: false, reason: "missing-capability" } : { ready: true, provider, model };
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
