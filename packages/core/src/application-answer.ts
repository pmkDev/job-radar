import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { JobRadarError } from "./errors.js";
import { checkFactIds, checkTermSupport, compareUndecided, judgeBorderline, type EvidenceProblem, type JudgeStage, type SimilarityStage, type StatementStatus } from "./evidence-support.js";
import type { JudgeReport } from "./explanation-judge.js";
import { checkSimilarityThresholds } from "./explanation-similarity.js";
import { languageName } from "./language.js";
import { postingLanguage } from "./posting-facts.js";
import type { ProfileMaster, ProfileVariant } from "./profile.js";
import { applicationAnswerSchema, APPLICATION_ANSWER_PROMPT_VERSION, APPLICATION_ANSWER_SCHEMA_VERSION, buildApplicationAnswerPrompt, MAX_QUESTION_CHARS } from "./prompts/application-answer.js";
import { explanationFacts } from "./prompts/explanation.js";
import { unnamedSkills } from "./skill-synonyms.js";

/** One sentence of a drafted answer, with the facts it names and what the evidence check found. */
export interface AnswerSentence {
  text: string;
  /** The fact ids the model gave. */
  factIds: string[];
  /** The texts of those that are in the profile. */
  factTexts: string[];
  status: StatementStatus;
  /** Empty exactly when the status is not `unsupported`. */
  problems: EvidenceProblem[];
  /** Set on a borderline sentence that no judge decided: it is "similar", but not fully checked. */
  note?: "not-fully-checked";
}

/** A drafted answer: the user reviews it, and each sentence says whether the profile backs it. */
export interface ApplicationAnswer {
  /** The language the answer was asked for, a code: the posting's language, or the fallback when the posting's is unclear. */
  language: "de" | "en";
  sentences: AnswerSentence[];
  promptVersion: string;
  schemaVersion: number;
  model: string;
  usage?: AiUsage;
  /** What the judge stage did; absent when no sentence was borderline. */
  judge?: JudgeReport;
}

export interface AnswerApplicationQuestionOptions {
  model: string;
  /** The pasted form question. Empty, or longer than `MAX_QUESTION_CHARS`, fails with `INVALID_OPTION`. */
  question: string;
  variant: ProfileVariant;
  /** The master profile the fact ids refer to. */
  master: ProfileMaster;
  posting: { title: string; company: string; text: string };
  /** The answer language when the posting's text does not tell German from English; `en` when left out. */
  fallbackLanguage?: "de" | "en";
  /** The embedding stage for sentences the skill list could not decide; without it no embedding call is made. */
  similarity?: SimilarityStage;
  /** The judge stage for borderline sentences; without it the judge is off. */
  judge?: JudgeStage;
}

interface RawAnswer {
  sentences: { text: string; factIds: string[] }[];
}

interface Prepared {
  question: string;
  language: "de" | "en";
  prompt: string;
}

function prepare(options: Omit<AnswerApplicationQuestionOptions, "model">): Prepared {
  const question = options.question.trim();
  if (question === "") throw new JobRadarError("INVALID_OPTION", "The question is empty");
  if (question.length > MAX_QUESTION_CHARS) throw new JobRadarError("INVALID_OPTION", `The question is longer than ${MAX_QUESTION_CHARS} characters`);
  const detected = postingLanguage(options.posting.text);
  const language = detected === "unknown" ? (options.fallbackLanguage ?? "en") : detected;
  const prompt = buildApplicationAnswerPrompt({ question, variant: options.variant, master: options.master, posting: options.posting, languageCode: language, languageName: languageName(language) ?? language });
  return { question, language, prompt };
}

/** Characters of an answer: up to a dozen sentences with their fact ids. An upper bound, not a forecast. */
const ANSWER_CHARS = 3000;

/**
 * The cost estimate before the call: what the prompt and the schema send for this question and posting, and an upper
 * bound of the answer, priced with the model of the task's setting (the CV generation task). The caller asks the user
 * when the plan needs confirmation and does not call `answerApplicationQuestion` when the task is switched off. Fails
 * with `INVALID_OPTION` like `answerApplicationQuestion`.
 */
export function planApplicationAnswer(setting: AiTaskSetting, options: Omit<AnswerApplicationQuestionOptions, "model">): BulkOperationPlan {
  const { prompt } = prepare(options);
  return planBulkOperation(setting, { task: "cv-generation", calls: 1, inputCharsPerCall: prompt.length + JSON.stringify(applicationAnswerSchema()).length, outputCharsPerCall: ANSWER_CHARS });
}

/**
 * Drafts the answer to a pasted application question, in the posting's language, as sentences that each name the profile
 * facts they rest on, and checks every sentence with the evidence check of the explanation. A sentence with no fact id,
 * or an id that is not in the profile, is `unsupported`; so is one that names a listed skill (`unnamedSkills`) that its
 * facts do not name. Otherwise the skill and synonym list marks it `supported`, and what it cannot decide goes to the
 * embedding stage and the judge band as in `explainFit`. The answer is validated against the schema; an invalid answer
 * gets one repair attempt, and a second one fails with `INVALID_MODEL_OUTPUT`. Fails with `INVALID_OPTION` for an empty
 * or oversized question or invalid thresholds, and with `UNSUPPORTED_CAPABILITY` when the provider cannot do structured
 * output, in each case before any request. Nothing of the profile, posting or question appears in an error.
 */
export async function answerApplicationQuestion(provider: AiProvider, options: AnswerApplicationQuestionOptions): Promise<ApplicationAnswer> {
  const { prompt, language } = prepare(options);
  if (options.similarity?.thresholds) checkSimilarityThresholds(options.similarity.thresholds);
  let usage: AiUsage | undefined;
  const { value } = await generateStructuredObserved(provider, { model: options.model, prompt, schema: applicationAnswerSchema() }, ({ answer }) => {
    if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
  });
  const facts = explanationFacts(options.master);
  const checked = (value as RawAnswer).sentences.map((sentence): AnswerSentence => {
    const ids = checkFactIds(sentence.factIds, facts);
    const base = { text: sentence.text, factIds: sentence.factIds, factTexts: ids.texts };
    if (ids.status === "unsupported") return { ...base, status: "unsupported", problems: ["fact-not-in-profile"] };
    if (unnamedSkills(sentence.text, ids.texts.join("\n")).length > 0) return { ...base, status: "unsupported", problems: ["quote-not-supporting"] };
    return { ...base, status: checkTermSupport(sentence.text, ids.texts.join("\n")), problems: [] };
  });
  const pairOf = (sentence: AnswerSentence) => ({ claim: sentence.text, text: sentence.factTexts.join("\n") });
  const embedded = options.similarity ? await compareUndecided(checked, pairOf, options.similarity) : { items: checked, borderline: [] };
  const { items, report } = await judgeBorderline(embedded.items, embedded.borderline, pairOf, options.judge);
  return { language, sentences: items, promptVersion: APPLICATION_ANSWER_PROMPT_VERSION, schemaVersion: APPLICATION_ANSWER_SCHEMA_VERSION, model: options.model, ...(usage ? { usage } : {}), ...(report ? { judge: report } : {}) };
}
