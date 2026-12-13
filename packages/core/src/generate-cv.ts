import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { postingLanguage } from "./posting-facts.js";
import type { ContactKind, ProfileMaster, ProfileVariant } from "./profile.js";
import { buildCvPrompt, CV_ANSWER_SCHEMA_VERSION, CV_PROMPT_VERSION, cvSchema, type CvSectionKind } from "./prompts/cv-generation.js";

/** The languages a CV is written in. */
export type CvLanguage = "de" | "en";

/** One line of a CV and the ids of the profile facts it rests on (at least one). */
export interface CvLine {
  text: string;
  factIds: string[];
}

export interface CvSection {
  kind: CvSectionKind;
  lines: CvLine[];
}

/** Standard headings of the fixed template, by language; data of the code, never produced by the model. */
export const CV_HEADINGS: Readonly<Record<CvLanguage, Readonly<Record<CvSectionKind, string>>>> = {
  en: { summary: "Summary", experience: "Experience", skills: "Skills", education: "Education", languages: "Languages" },
  de: { summary: "Profil", experience: "Berufserfahrung", skills: "Kenntnisse", education: "Ausbildung", languages: "Sprachen" },
};

/** A structured CV: what the model wrote as sections of lines with fact references, and the profile's own name and contact. */
export interface StructuredCv {
  schemaVersion: number;
  promptVersion: string;
  model: string;
  language: CvLanguage;
  headings: Record<CvSectionKind, string>;
  /** Copied from the profile; the model never sees or produces it. */
  contact: { kind: ContactKind; value: string }[];
  sections: CvSection[];
  /** The tokens of every answer that reached the provider, when it reports them. */
  usage?: AiUsage;
}

export interface GenerateCvOptions {
  model: string;
  variant: ProfileVariant;
  master: ProfileMaster;
  posting: { title: string; company: string; text: string };
  /** The language of the CV; by default the posting's, and English when that cannot be told. */
  language?: CvLanguage;
}

interface RawCv {
  sections: CvSection[];
}

function cvLanguage({ language, posting }: Pick<GenerateCvOptions, "language" | "posting">): CvLanguage {
  if (language) return language;
  const detected = postingLanguage(posting.text);
  return detected === "de" ? "de" : "en";
}

function promptFor(options: Omit<GenerateCvOptions, "model">): string {
  const language = cvLanguage(options);
  return buildCvPrompt({ variant: options.variant, master: options.master, posting: options.posting, language, languageName: language === "de" ? "German" : "English" });
}

/** Characters of an answer: a CV with a few dozen lines and their fact ids. An upper bound, not a forecast. */
const ANSWER_CHARS = 8000;

/**
 * Plans the one call of `generateCv` for the cost guard, before it is made: what the prompt and the schema send for this
 * posting and variant, and an upper bound of the answer, priced with the model of the task's setting. The caller asks the
 * user when the plan needs confirmation and does not call `generateCv` when the task is switched off.
 */
export function planCvGeneration(setting: AiTaskSetting, options: Omit<GenerateCvOptions, "model">): BulkOperationPlan {
  return planBulkOperation(setting, { task: "cv-generation", calls: 1, inputCharsPerCall: promptFor(options).length + JSON.stringify(cvSchema()).length, outputCharsPerCall: ANSWER_CHARS });
}

/**
 * Asks the provider for a CV of the profile's facts for the posting: sections of lines, each with the ids of the facts it
 * rests on. The answer is validated against the schema; an invalid answer gets one repair attempt, and a second one fails
 * with `INVALID_MODEL_OUTPUT`. The headings follow the CV language (the posting's, German or English); name and contact are
 * copied from the profile and never reach the model. The profile and the variant are not changed. Whether the lines are
 * backed by their facts is not checked here. Fails with `UNSUPPORTED_CAPABILITY` when the provider cannot do structured
 * output. Nothing of the posting or the profile appears in an error.
 */
export async function generateCv(provider: AiProvider, options: GenerateCvOptions): Promise<StructuredCv> {
  const { model, master } = options;
  const language = cvLanguage(options);
  const prompt = promptFor(options);
  let usage: AiUsage | undefined;
  const { value } = await generateStructuredObserved(provider, { model, prompt, schema: cvSchema() }, ({ answer }) => {
    if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
  });
  const raw = value as RawCv;
  return {
    schemaVersion: CV_ANSWER_SCHEMA_VERSION,
    promptVersion: CV_PROMPT_VERSION,
    model,
    language,
    headings: { ...CV_HEADINGS[language] },
    contact: master.contact.map(({ kind, value: text }) => ({ kind, value: text })),
    sections: raw.sections.map(({ kind, lines }) => ({ kind, lines: lines.map(({ text, factIds }) => ({ text, factIds: [...factIds] })) })),
    ...(usage ? { usage } : {}),
  };
}
