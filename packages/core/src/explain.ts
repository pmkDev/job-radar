import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { JobRadarError } from "./errors.js";
import { findQuote, type QuoteRange } from "./find-quote.js";
import { LANGUAGE_CODE, languageName } from "./language.js";
import { findSkillFact, MAX_SKILL_NAME_LENGTH, sameSkillName, type ProfileMaster, type ProfileVariant } from "./profile.js";
import type { Embedder } from "./dense.js";
import { judgeSupport, planJudge, type JudgeCalibration, type JudgeReport } from "./explanation-judge.js";
import { checkSimilarityThresholds, compareByEmbedding, DEFAULT_SIMILARITY_THRESHOLDS, type SimilarityThresholds } from "./explanation-similarity.js";
import { quoteSupportsClaim } from "./skill-synonyms.js";
import { buildExplanationPrompt, explanationFacts, explanationPostingText, explanationSchema, explanationTextCut, EXPLANATION_PROMPT_VERSION, MAX_SUGGESTED_SKILLS } from "./prompts/explanation.js";

/** Why a statement is not backed by the posting or the profile. */
export type EvidenceProblem = "quote-not-in-posting" | "fact-not-in-profile" | "quote-not-similar" | "quote-not-supporting";

/**
 * What is known about a statement. `unsupported`: its quote is not in the posting, its fact id is not in the profile, or
 * (with an embedder) the quote and the claim are less similar than the lower threshold. `supported`: the quote and the
 * fact exist, and the skill and synonym list confirms that the quote names the claim (its wording or a listed synonym
 * occurs in it). `similar`: the list could not decide, and the embedding similarity of claim and quote is at or above
 * the upper threshold. `unchecked`: nothing contradicts it, but no stage decided it (the list could not, and there is no
 * embedder, or it failed), so it is neither called supported nor unsupported. A borderline statement (the similarity lies
 * between the thresholds) goes to the judge when that is on and calibrated: its answer makes it `supported`, or
 * `unsupported` with the problem `quote-not-supporting`. Otherwise (judge off, not calibrated, over its limit or failed) it
 * is `similar` with the note `not-fully-checked`; a judge never makes a statement `supported` except by its answer.
 */
export type StatementStatus = "supported" | "similar" | "unsupported" | "unchecked";

/** A requirement the profile meets, with the posting's quote and the profile fact the model relies on. */
export interface ExplainedStatement {
  requirement: string;
  quote: string;
  factId: string;
  /** The text of the fact, when the profile has it. */
  factText?: string;
  /** Where the quote is in the text that was sent, when it is there. */
  quoteRange?: QuoteRange;
  status: StatementStatus;
  /** Empty exactly when the status is not `unsupported`. */
  problems: EvidenceProblem[];
  /** Set on a borderline statement that no judge decided: it is "similar", but not fully checked. */
  note?: "not-fully-checked";
}

/**
 * A skill the posting asks for and the profile does not list, which the person probably has: a question for the user
 * ("Do you have X?"). Nothing is added to the profile before the user confirms it.
 */
export interface SuggestedSkill {
  skill: string;
  /** Why the model thinks the person has it. */
  reason: string;
  /** The passage of the posting that asks for the skill. */
  quote: string;
  /** Where the quote is in the text that was sent, when it is there. */
  quoteRange?: QuoteRange;
  /** False when the quote is not in the posting: the question is flagged, as an invented requirement would be. */
  quoteInPosting: boolean;
}

/** The verdict on one posting for one role variant. */
export interface FitExplanation {
  mustHavesMet: ExplainedStatement[];
  mustHavesMissing: string[];
  niceToHavesMet: ExplainedStatement[];
  niceToHavesMissing: string[];
  /** Skills to ask the user about; none the profile lists, at most `MAX_SUGGESTED_SKILLS`, each skill once. */
  suggestedSkills: SuggestedSkill[];
  impression: string;
  /** 0 to 100, a whole number. */
  score: number;
  promptVersion: string;
  model: string;
  /** Whether the posting's text was longer than `MAX_EXPLANATION_POSTING_CHARS` and its end was not sent; the quotes were checked against the part that was. */
  textCut: boolean;
  /** The tokens of every answer that reached the provider, when it reports them. */
  usage?: AiUsage;
  /** What the judge stage did; absent when no statement was borderline. */
  judge?: JudgeReport;
}

export interface ExplainFitOptions {
  model: string;
  variant: ProfileVariant;
  /** The master profile the variant's fact ids refer to. */
  master: ProfileMaster;
  posting: { title: string; company: string; text: string };
  /** The language of the UI as a code such as `en` or `de`; what the model composes itself is in this language, quotes stay in the posting's. */
  uiLanguage: string;
  /**
   * The embedding stage for statements the synonym list could not decide: the embedder (the model of the embedding task)
   * and the thresholds (`DEFAULT_SIMILARITY_THRESHOLDS` when left out). Without an embedder the stage does not run and no
   * call is made. An embedder that fails leaves those statements `unchecked`: the verdict is not lost.
   */
  similarity?: { embedder: Embedder; thresholds?: SimilarityThresholds };
  /**
   * The judge stage for borderline statements: the provider and the setting of the judge task, and its calibration
   * state. The judge is asked only when its setting is enabled, `calibration` is `calibrated` and its estimate is within
   * the task's limit; otherwise no call is made. Without this option the judge is off. A failing judge never breaks the
   * explanation: the statements fall back to "similar" with the note.
   */
  judge?: { provider: AiProvider; setting: AiTaskSetting; calibration: JudgeCalibration };
}

interface RawStatement {
  requirement: string;
  quote: string;
  factId: string;
}

interface RawSuggestedSkill {
  skill: string;
  reason: string;
  quote: string;
}

interface RawVerdict {
  mustHavesMet: RawStatement[];
  mustHavesMissing: string[];
  niceToHavesMet: RawStatement[];
  niceToHavesMissing: string[];
  /** Left out by a model that has nothing to suggest. */
  suggestedSkills?: RawSuggestedSkill[];
  impression: string;
  score: number;
}

function checkStatement(statement: RawStatement, sent: string, facts: ReadonlyMap<string, string>): ExplainedStatement {
  const range = findQuote(sent, statement.quote);
  const factText = facts.get(statement.factId);
  const problems: EvidenceProblem[] = [...(range === null ? ["quote-not-in-posting" as const] : []), ...(factText === undefined ? ["fact-not-in-profile" as const] : [])];
  return {
    ...statement,
    ...(factText === undefined ? {} : { factText }),
    ...(range === null ? {} : { quoteRange: range }),
    status: problems.length > 0 ? "unsupported" : quoteSupportsClaim(statement.requirement, statement.quote) ? "supported" : "unchecked",
    problems,
  };
}

/**
 * The embedding stage: statements still `unchecked` get the verdict of the cosine similarity of claim and quote
 * (`similar`, `unsupported` with the problem `quote-not-similar`, or borderline). One embedder call serves all of them;
 * none is made when the earlier stages decided every statement. A borderline statement is returned as `similar` with the
 * note, and listed in `borderline`, for the judge stage to decide.
 */
async function compareUndecided(statements: readonly ExplainedStatement[], { embedder, thresholds = DEFAULT_SIMILARITY_THRESHOLDS }: NonNullable<ExplainFitOptions["similarity"]>): Promise<{ statements: ExplainedStatement[]; borderline: number[] }> {
  const undecided = statements.filter((statement) => statement.status === "unchecked");
  let verdicts;
  try {
    verdicts = await compareByEmbedding(embedder, undecided.map(({ requirement, quote }) => ({ claim: requirement, quote })), thresholds);
  } catch {
    return { statements: [...statements], borderline: [] };
  }
  const byStatement = new Map(undecided.map((statement, index) => [statement, verdicts[index]]));
  const borderline: number[] = [];
  const compared = statements.map((statement, index): ExplainedStatement => {
    const verdict = byStatement.get(statement);
    if (verdict === "similar") return { ...statement, status: "similar" };
    if (verdict === "unsupported") return { ...statement, status: "unsupported", problems: ["quote-not-similar"] };
    if (verdict === "borderline") {
      borderline.push(index);
      return { ...statement, status: "similar", note: "not-fully-checked" };
    }
    return statement;
  });
  return { statements: compared, borderline };
}

/**
 * The judge stage: the borderline statements (by index) go to the judge in one call when it is on, calibrated and within
 * its limit. Its answer makes a statement `supported` (no note) or `unsupported`; any other outcome leaves the statements
 * as they are, "similar" with the note.
 */
async function judgeBorderline(statements: ExplainedStatement[], borderline: readonly number[], judge: ExplainFitOptions["judge"]): Promise<{ statements: ExplainedStatement[]; report: JudgeReport | undefined }> {
  if (borderline.length === 0) return { statements, report: undefined };
  const skipped = (reason: "off" | "not-calibrated" | "over-limit") => ({ statements, report: { outcome: "skipped", reason } as const });
  if (!judge || !judge.setting.enabled) return skipped("off");
  if (judge.calibration !== "calibrated") return skipped("not-calibrated");
  const pairs = borderline.map((index) => ({ claim: (statements[index] as ExplainedStatement).requirement, quote: (statements[index] as ExplainedStatement).quote }));
  if (planJudge(judge.setting, pairs).status !== "within-limit") return skipped("over-limit");
  const model = judge.setting.model;
  let answers: boolean[];
  try {
    answers = await judgeSupport(judge.provider, model, pairs);
  } catch (error) {
    return { statements, report: { outcome: "failed", model, code: error instanceof JobRadarError ? error.code : "UNEXPECTED_RESPONSE" } };
  }
  const judged = [...statements];
  borderline.forEach((index, position) => {
    const { note: _note, ...statement } = judged[index] as ExplainedStatement;
    judged[index] = answers[position] === true ? { ...statement, status: "supported" } : { ...statement, status: "unsupported", problems: ["quote-not-supporting"] };
  });
  return { statements: judged, report: { outcome: "judged", model } };
}

/**
 * The suggestions to ask the user about: a skill the profile already lists is not offered, nor is one that an earlier
 * suggestion already names or whose name is too long to be a skill, and the list is cut at `MAX_SUGGESTED_SKILLS`. The quote is checked like any other.
 */
function checkSuggestions(raw: readonly RawSuggestedSkill[], sent: string, master: ProfileMaster): SuggestedSkill[] {
  const offered: SuggestedSkill[] = [];
  for (const suggestion of raw) {
    const skill = suggestion.skill.replace(/\s+/g, " ").trim();
    if (skill === "" || skill.length > MAX_SKILL_NAME_LENGTH || findSkillFact(master, skill) || offered.some((earlier) => sameSkillName(earlier.skill, skill))) continue;
    const range = findQuote(sent, suggestion.quote);
    offered.push({ skill, reason: suggestion.reason, quote: suggestion.quote, ...(range === null ? {} : { quoteRange: range }), quoteInPosting: range !== null });
  }
  return offered.slice(0, MAX_SUGGESTED_SKILLS);
}

function promptFor({ variant, master, posting, uiLanguage }: ExplainFitOptions): string {
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");
  const uiLanguageName = languageName(uiLanguage);
  return buildExplanationPrompt({ variant, master, posting, uiLanguage, ...(uiLanguageName ? { uiLanguageName } : {}) });
}

/** Characters of an answer: a verdict with a dozen statements, each with a quote and a fact, and the impression. An upper bound, not a forecast. */
const ANSWER_CHARS = 6000;

/**
 * Plans the one call of `explainFit` for the cost guard: what the prompt and the schema send for this posting (its text
 * at most up to the limit) and an upper bound of the answer, priced with the model of the task's setting. The caller asks
 * the user when the plan needs confirmation and does not call `explainFit` when the task is switched off. Fails with
 * `INVALID_OPTION` like `explainFit`.
 */
export function planExplanation(setting: AiTaskSetting, options: Omit<ExplainFitOptions, "model">): BulkOperationPlan {
  const prompt = promptFor({ ...options, model: setting.model });
  return planBulkOperation(setting, { task: "explanation", calls: 1, inputCharsPerCall: prompt.length + JSON.stringify(explanationSchema()).length, outputCharsPerCall: ANSWER_CHARS });
}

/**
 * Asks the provider why the posting fits the variant, and checks the evidence of every statement: a quote that is not
 * in the posting, or a fact id that is not in the profile, makes the statement `unsupported`; otherwise the skill and
 * synonym list marks it `supported` when the quote names the claim; what the list cannot tell goes to the embedding
 * stage when `similarity` is given (`similar`, `unsupported` or, between the thresholds, borderline: the judge decides those when it is on and calibrated, otherwise they are `similar` with a note). The answer is validated
 * against the schema; an invalid answer gets one repair attempt, and a second one fails with `INVALID_MODEL_OUTPUT`.
 * Fails with `UNSUPPORTED_CAPABILITY` when the provider cannot do structured output and with `INVALID_OPTION` for an
 * UI language that is no code. Nothing of the posting or the profile appears in an error.
 */
export async function explainFit(provider: AiProvider, options: ExplainFitOptions): Promise<FitExplanation> {
  const { model, master, posting } = options;
  const prompt = promptFor(options);
  // Checked before the call, so that wrong thresholds never cost a request.
  if (options.similarity?.thresholds) checkSimilarityThresholds(options.similarity.thresholds);
  let usage: AiUsage | undefined;
  const { value } = await generateStructuredObserved(provider, { model, prompt, schema: explanationSchema() }, ({ answer }) => {
    if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
  });
  const verdict = value as RawVerdict;
  const sent = explanationPostingText(posting.text);
  const facts = explanationFacts(master);
  const checked = [...verdict.mustHavesMet, ...verdict.niceToHavesMet].map((statement) => checkStatement(statement, sent, facts));
  const embedded = options.similarity ? await compareUndecided(checked, options.similarity) : { statements: checked, borderline: [] };
  const { statements: compared, report: judgeReport } = await judgeBorderline(embedded.statements, embedded.borderline, options.judge);
  return {
    mustHavesMet: compared.slice(0, verdict.mustHavesMet.length),
    mustHavesMissing: verdict.mustHavesMissing,
    niceToHavesMet: compared.slice(verdict.mustHavesMet.length),
    niceToHavesMissing: verdict.niceToHavesMissing,
    suggestedSkills: checkSuggestions(verdict.suggestedSkills ?? [], sent, master),
    impression: verdict.impression,
    score: verdict.score,
    promptVersion: EXPLANATION_PROMPT_VERSION,
    model,
    textCut: explanationTextCut(posting.text),
    ...(usage ? { usage } : {}),
    ...(judgeReport ? { judge: judgeReport } : {}),
  };
}
