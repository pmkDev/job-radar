import {
  APPLICATION_ANSWER_PROMPT_VERSION,
  CV_EXTRACTION_PROMPT_VERSION,
  CV_PROMPT_VERSION,
  EMPLOYER_RESEARCH_PROMPT_VERSION,
  EXPLANATION_PROMPT_VERSION,
  FREE_TEXT_FACTS_PROMPT_VERSION,
  JUDGE_PROMPT_VERSION,
  MAIL_CLASSIFICATION_PROMPT_VERSION,
  RERANKING_PROMPT_VERSION,
  REJECTION_SUMMARY_PROMPT_VERSION,
  VARIANT_SUGGESTIONS_PROMPT_VERSION,
  type AiCallContext,
} from "@job-radar/core";

/**
 * The task and prompt version that every AI call of the web app is recorded with, by feature, so that the telemetry
 * view can group cost and errors per task. Every feature that asks for a provider names its call here. The key test
 * is the one call that names no task (see `aiKeyTester`): it is no work of a task. The embedding task has no prompt.
 */
export const AI_CALLS = {
  reranking: { task: "reranking", promptVersion: RERANKING_PROMPT_VERSION },
  embedding: { task: "embedding" },
  explanation: { task: "explanation", promptVersion: EXPLANATION_PROMPT_VERSION },
  judge: { task: "judge", promptVersion: JUDGE_PROMPT_VERSION },
  research: { task: "research", promptVersion: EMPLOYER_RESEARCH_PROMPT_VERSION },
  mailClassification: { task: "mail-classification", promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION },
  rejectionSummary: { task: "rejection-summary", promptVersion: REJECTION_SUMMARY_PROMPT_VERSION },
  cvExtraction: { task: "cv-extraction", promptVersion: CV_EXTRACTION_PROMPT_VERSION },
  freeTextFacts: { task: "cv-extraction", promptVersion: FREE_TEXT_FACTS_PROMPT_VERSION },
  variantSuggestions: { task: "cv-extraction", promptVersion: VARIANT_SUGGESTIONS_PROMPT_VERSION },
  cvGeneration: { task: "cv-generation", promptVersion: CV_PROMPT_VERSION },
  /** Application answers run on the CV generation task's setting. */
  applicationAnswer: { task: "cv-generation", promptVersion: APPLICATION_ANSWER_PROMPT_VERSION },
} as const satisfies Record<string, AiCallContext>;
