export {
  DEFAULT_FRESHNESS_MS,
  DEFAULT_RETENTION_MS,
  DESCRIPTION_TTL_MS,
  isJobSummary,
  memoryCacheStore,
  type CacheMode,
  type CacheOptions,
  type CacheStore,
} from "./cache.js";
export {
  embed,
  generateStructured,
  searchWeb,
  type AiCapabilities,
  type AnswerCheck,
  type AiPdfDocument,
  type AiProvider,
  type AiUsage,
  type Citation,
  type EmbeddingRequest,
  type EmbeddingResult,
  type StructuredAnswer,
  type StructuredRequest,
  type StructuredResult,
  type WebSearchRequest,
  type WebSearchResult,
} from "./ai-provider.js";
export {
  instrumentAiProvider,
  parseAiCallRecord,
  summarizeAiCalls,
  type AiCallTotals,
  noopTelemetrySink,
  reportAiCacheHit,
  type AiCacheHit,
  type AiCallContext,
  type AiCallCost,
  type AiCallRecord,
  type AiOperation,
  type AiTelemetrySink,
  type InstrumentOptions,
} from "./ai-telemetry.js";
export {
  callQuality,
  costByMonthAndTask,
  qualityByTaskAndProvider,
  type CallQuality,
  type MonthlyTaskCost,
  type TaskProviderQuality,
} from "./telemetry-aggregates.js";
export {
  memoryTelemetryStore,
  normalizeTelemetryRange,
  parseTelemetryDataset,
  readTelemetryRecord,
  TELEMETRY_SCHEMA_VERSION,
  telemetrySinkOn,
  type StoredTelemetry,
  type TelemetryDataset,
  type TelemetryRange,
  type TelemetryStore,
} from "./telemetry-store.js";
export {
  AI_PRICES,
  AI_PRICE_TABLE_VERSION,
  costOfTokens,
  DEFAULT_SEARCHES_PER_CALL,
  estimateAiCost,
  WEB_SEARCH_PRICES,
  webSearchUsdPerSearch,
  type CostEstimate,
  type CostEstimateRequest,
  type ModelPrice,
  type TokenEstimate,
} from "./ai-prices.js";
export {
  AI_PRESET_IDS,
  AI_PRESET_LABELS,
  AI_PROVIDER_IDS,
  AI_PROVIDERS,
  AI_TASK_IDS,
  AI_TASKS,
  applyAiPreset,
  BROWSER_CAPABILITIES,
  defaultAiTaskSettings,
  modelFamily,
  OPENAI_PINNED_MODEL,
  sameFamilyWarning,
  suggestedAiModel,
  unpinnedModelProblem,
  type AiAvailability,
  type AiPresetId,
  type AiPresetResult,
  type AiProviderId,
  type AiProviderInfo,
  type AiTaskDefinition,
  type AiTaskId,
  type AiTaskSetting,
  type AiTaskSettings,
  type DisabledAiTask,
} from "./ai-tasks.js";
export { planBulkOperation, type BulkCostEstimate, type BulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
export { anthropicProvider, ANTHROPIC_DEFAULT_TIMEOUTS_MS, ANTHROPIC_VERSION, type AnthropicProviderOptions } from "./anthropic-provider.js";
export { geminiProvider, type GeminiProviderOptions } from "./gemini-provider.js";
export { openAiCompatibleProvider, OLLAMA_REQUEST_TIMEOUT_MS, type OpenAiCompatibleFlavor, type OpenAiCompatibleProviderOptions } from "./openai-compatible-provider.js";
export {
  ANTHROPIC_MESSAGES_URL,
  aiEndpointOrigins,
  checkAiEndpoint,
  FIXED_AI_ENDPOINTS,
  FIXED_AI_ORIGINS,
  GEMINI_API_BASE,
  isThisMachine,
  OLLAMA_ENDPOINT,
  OPENAI_ENDPOINT,
  parseAiEndpointList,
  type AiEndpointCheck,
  type AiEndpointOptions,
  type AiEndpointProblem,
} from "./ai-endpoint.js";
export {
  BROWSER_EMBEDDING_MODEL_ID,
  BROWSER_MODEL,
  BROWSER_MODEL_CANDIDATES,
  BROWSER_MODEL_ORIGINS,
  browserModelCandidate,
  browserModelFileUrl,
  isBrowserModelPinned,
  isCommitRevision,
  type BrowserModelCandidate,
  type BrowserModelFile,
  type BrowserModelPin,
} from "./browser-model.js";
export { fakeAiProvider, type FakeAiProvider, type FakeAiScript } from "./fake-ai-provider.js";
export { schemaProblems, type JsonSchema, type JsonSchemaType } from "./json-schema.js";
export {
  changeProfile,
  changeVariant,
  CONTACT_KINDS,
  InvalidProfileError,
  EMPLOYMENT_TYPES,
  MAX_PROFILE_VARIANTS,
  parseProfile,
  parseProfileText,
  PROFILE_SCHEMA_VERSION,
  SALARY_PERIODS,
  SENIORITY_LEVELS,
  CURRENCY_PATTERN,
  LANGUAGE_CODE_PATTERN,
  MAX_HOURS_PER_WEEK,
  MIN_HOURS_PER_WEEK,
  type CertificationFact,
  type ContactFact,
  type ContactKind,
  type EducationFact,
  type EmploymentType,
  type HardConditions,
  type HoursWish,
  type LanguageFact,
  type MinimumSalary,
  type PositionFact,
  type Profile,
  type ProfileChange,
  type ProfileMaster,
  type ProfileProblem,
  type ProfileRule,
  type ProfileVariant,
  type SalaryPeriod,
  type SeniorityLevel,
  type SkillFact,
  type SkillWeight,
  suggestionFactIds,
  addSkillFact,
  findSkillFact,
  MAX_SKILL_NAME_LENGTH,
  sameSkillName,
  skillFactIdFor,
  type AddedSkill,
} from "./profile.js";
export { extractFacts, extractProfile, planFactsExtraction, planProfileExtraction, type EstimatedValue, type ExtractFactsOptions, type ExtractProfileOptions, type FactsDraft, type ProfileDraft } from "./profile-extraction.js";
export { CV_EXTRACTION_PROMPT_VERSION } from "./prompts/cv-extraction.js";
export { FREE_TEXT_FACTS_PROMPT_VERSION } from "./prompts/free-text-facts.js";
export { planVariantSuggestions, suggestVariants, variantIdFor, type SuggestVariantsOptions, type VariantSuggestions } from "./variant-suggestion.js";
export { VARIANT_SUGGESTIONS_PROMPT_VERSION, type VariantSuggestionEstimates } from "./prompts/variant-suggestions.js";
export { memoryDocumentStore, type DocumentStore } from "./document-store.js";
export {
  CRITERIA_MAX_LENGTH,
  LABEL_SCHEMA_VERSION,
  labelStoreOn,
  parseCriteria,
  parseLabel,
  parseLabelDataset,
  parseLabelDatasetText,
  RATINGS,
  serializeLabelDataset,
  type Label,
  type LabelDataset,
  type LabelStore,
  type PostingSnapshot,
  type Rating,
  type RatingRequest,
} from "./labels.js";
export {
  APPLICATION_EVENT_KINDS,
  APPLICATION_SCHEMA_VERSION,
  applicationFor,
  applicationStoreOn,
  hasProgress,
  MAX_EXCERPT_CHARS,
  parseApplication,
  parseApplicationDataset,
  withAppliedOn,
  type Application,
  type ApplicationDataset,
  type ApplicationEvent,
  type ApplicationEventKind,
  type ApplicationStore,
  type NewApplication,
} from "./applications.js";
export { BACKFILL_SOURCE_ID, backfilledApplication, isBackfilled, type BackfillInput, type BackfillProblems, type BackfillResult } from "./application-backfill.js";
export {
  ADDABLE_EVENT_KINDS,
  applicationDisplayStatus,
  applicationsNewestFirst,
  applicationStatus,
  DEFAULT_NO_ANSWER_DAYS,
  isNoAnswerPeriod,
  lastEventOn,
  withEventAdded,
  withEventChanged,
  withEventRemoved,
  withNotes,
  type ApplicationDisplayStatus,
} from "./application-timeline.js";
export {
  applicationOutcome,
  exportOutcomes,
  OUTCOME_CLASSES,
  OUTCOME_SCHEMA_VERSION,
  parseOutcomeDataset,
  parseOutcomeDatasetText,
  POSITIVE_OUTCOMES,
  serializeOutcomeDataset,
  type ApplicationOutcome,
  type OutcomeClass,
  type OutcomeDataset,
  type OutcomeEntry,
  type OutcomeExclusions,
} from "./application-outcomes.js";
export {
  applicationStatistics,
  THIN_GROUP_SIZE,
  type ApplicationStatistics,
  type StatisticsGroup,
  type StatisticsOptions,
} from "./application-statistics.js";
export { rankApplicationsForMail, statusForMailClass, withMailRecorded, type ApplicationProposal, type MailRecord, type MailSubject } from "./mail-match.js";
export { redactMail, type MailRedaction } from "./mail-redaction.js";
export { classifyMail, planMailClassification, type ClassifyMailOptions, type MailClassification } from "./mail-classification.js";
export { MAIL_CLASSES, MAIL_CLASSIFICATION_PROMPT_VERSION, MAX_MAIL_CHARS, type MailClass } from "./prompts/mail-classification.js";
export {
  MAX_SUMMARY_APPLICATIONS,
  MIN_REJECTIONS_FOR_SUMMARY,
  MIN_THEME_APPLICATIONS,
  planRejectionSummary,
  rejectionSummaryScope,
  summarizeRejections,
  type RejectionSummary,
  type RejectionSummaryScope,
  type RejectionTheme,
  type SummarizeRejectionsOptions,
} from "./rejection-summary.js";
export { acceptSuggestion, MAX_SUGGESTED_PATTERNS, patternSetKey, patternSuggestionFrom, pendingSuggestions, type PatternSuggestion, type SuggestedPatternProblem } from "./pattern-suggestion.js";
export { MAX_POSTING_CHARS, MAX_REJECTION_THEMES, REJECTION_SUMMARY_PROMPT_VERSION } from "./prompts/rejection-summary.js";
export { PROFILE_DOCUMENT_ID, profileStoreOn, type ProfileStore } from "./profile-store.js";
export { redactingStore, withoutSecrets } from "./secrets.js";
export { testCredential, type CredentialTestResult } from "./credential-test.js";
export { companyIdentity, namesCompany } from "./company-identity.js";
export {
  MIN_TREND_OBSERVATIONS,
  MIN_TREND_SPAN_DAYS,
  OPEN_POSITIONS_RETENTION_MONTHS,
  OPEN_POSITIONS_SCHEMA_VERSION,
  openPositionCounts,
  openPositionsKey,
  openPositionStoreOn,
  openPositionTrend,
  parseOpenPositionDataset,
  pruneOpenPositions,
  recordOpenPositions,
  STABLE_CHANGE,
  TREND_LOOKBACK_DAYS,
  TREND_MAX_AGE_DAYS,
  type OpenPositionCount,
  type OpenPositionDataset,
  type OpenPositionEntry,
  type OpenPositionStore,
  type OpenPositionTrend,
} from "./open-positions.js";
export {
  assessRisk,
  DEFAULT_SIZE_CLASS,
  growthSignal,
  parseRiskWeights,
  RISK_FINDINGS,
  LEGAL_DISPUTE_KINDS,
  RISK_PENALTY_CAP,
  RISK_PENALTY_KEYS,
  RISK_SIGNAL_IDS,
  RISK_WEIGHTS,
  SIZE_CLASSES,
  type LegalDisputeKind,
  type RiskAssessment,
  type RiskDisputeLine,
  type ResearchCitation,
  type RiskPenaltyKey,
  type RiskSignal,
  type RiskSignalId,
  type RiskSignalLine,
  type RiskSource,
  type RiskWeightRow,
  type RiskWeights,
  type SizeClass,
} from "./employer-risk.js";
export {
  assessEmployer,
  planEmployerResearch,
  researchRiskSignals,
  type AssessEmployerOptions,
  type DisputeSignal,
  type EmployerAssessment,
  type EmployerResearchOptions,
  type EmployerSignal,
  type UnknownReason,
} from "./employer-research.js";
export {
  assessmentOf,
  cachedResearch,
  parseResearchDataset,
  recordOf,
  rememberResearch,
  researchFreshness,
  researchStoreOn,
  RESEARCH_SCHEMA_VERSION,
  RESEARCH_VALIDITY_DAYS,
  type CachedResearch,
  type ResearchDataset,
  type ResearchFreshness,
  type ResearchRecord,
  type ResearchStore,
  type StoredResearch,
} from "./research-cache.js";
export { DISPUTE_FINDINGS, EMPLOYER_RESEARCH_PROMPT_VERSION, RESEARCHED_SIGNAL_IDS, type DisputeFinding, type ResearchedSignalId } from "./prompts/employer-research.js";
export { dedupeJobs } from "./dedupe.js";
export { loadDescriptionWith, type DescriptionOptions } from "./descriptions.js";
export { JOB_RADAR_ERROR_CODES, JobRadarError, type JobRadarErrorCode } from "./errors.js";
export { findCompany, type FindOptions, type FindResult, type FoundBoard, type ProbeFailure } from "./find.js";
export { findQuote, type QuoteRange } from "./find-quote.js";
export { htmlToText } from "./html-text.js";
export { parseCompensation, type CompensationCurrency, type CompensationPeriod, type KnownCompensation, type ParsedCompensation } from "./compensation.js";
export { postingHours, postingLanguage, postingSeniority, type NumberRange, type PostingHours, type PostingLanguage, type Seniority } from "./posting-facts.js";
export {
  DEFAULT_MAX_TEXT_LOADS,
  HARD_CONDITIONS,
  RANK_STAGES,
  rankJobs,
  type Bm25Options,
  type DenseOptions,
  type DenseScore,
  type DroppedJob,
  type FullTextOptions,
  type FusedScore,
  type FusionOptions,
  type HardCondition,
  type LexicalScore,
  type RankableJob,
  type RankedJob,
  type RankOptions,
  type RankResult,
  type RankStage,
  type RankStageEvent,
  type RankStageReport,
  type RankStageSwitches,
  type TextLoader,
  type TextMissingReason,
} from "./rank-jobs.js";
export {
  computeShortlist,
  DEFAULT_SHORTLIST_SIZE,
  parseShortlist,
  SHORTLIST_SCHEMA_VERSION,
  shortlistStoreOn,
  type Shortlist,
  type ShortlistEntry,
  type ShortlistOptions,
  type ShortlistStore,
} from "./shortlist.js";
export {
  COVERAGE_TOP,
  coverageOfTop,
  datasetHints,
  DISAGREEMENT_LIMIT,
  markedUnrated,
  mergeSuggestions,
  rankDisagreements,
  topUnrated,
  type Coverage,
  type DatasetHints,
  type DatasetHintsInput,
  type MarkedAs,
  type MarkedPosting,
  type Suggestion,
  type SuggestionReason,
} from "./dataset-coverage.js";
export { orderShortlistByTotal, shortlistCompanyKey, shortlistRiskSignals, type RankedShortlistEntry, type ShortlistPatterns, type ShortlistRiskOptions } from "./shortlist-order.js";
export {
  DEFAULT_RERANK_BATCH_SIZE,
  DEFAULT_RERANK_TOP,
  fallbackMatch,
  planRerankRun,
  planReranking,
  type MatchScore,
  type MatchSource,
  type NoRerankerReason,
  type RerankCacheOptions,
  type RerankOptions,
  type Reranker,
  type RerankRun,
  type RerankRunPlan,
} from "./rerank.js";
export {
  cachedRerankOf,
  memoryRerankCache,
  rerankCacheKey,
  rerankTextHash,
  type CachedRerank,
  type RerankCache,
  type RerankCacheKeyInput,
} from "./rerank-cache.js";
export {
  explainFitCached,
  explanationCacheKey,
  explanationKeyFor,
  explanationStoreOn,
  explanationTextHash,
  EXPLANATION_SCHEMA_VERSION,
  parseExplanationDataset,
  parseFitExplanation,
  storedExplanation,
  latestStoredExplanation,
  type CachedExplanation,
  type EarlierExplanation,
  type ExplanationCacheKeyInput,
  type ExplanationCacheOptions,
  type ExplanationDataset,
  type ExplanationStore,
  type StoredExplanation,
} from "./explanation-cache.js";
export { checkSimilarityThresholds, compareByEmbedding, DEFAULT_SIMILARITY_THRESHOLDS, similarityVerdict, type SimilarityThresholds, type SimilarityVerdict } from "./explanation-similarity.js";
export { cohensKappa, JUDGE_CALIBRATIONS, JUDGE_KAPPA_THRESHOLD, judgeCalibrationFor, judgeVerdictsCounted, parseJudgeCalibrationRecords, type JudgeCalibrationRecord, type KappaResult } from "./judge-calibration.js";
export { judgeSupport, JUDGE_PROMPT_VERSION, planJudge, type JudgeCalibration, type JudgedPair, type JudgeReport, type JudgeSkipReason } from "./explanation-judge.js";
export { checkClaimSupport, checkFactIds, checkTermSupport, planJudgeBand, type ClaimSupport, type ClaimSupportOptions, type JudgeStage, type SimilarityStage, type SupportVerdict } from "./evidence-support.js";
export {
  applicationAnswerStoreOn,
  APPLICATION_ANSWER_STORE_SCHEMA_VERSION,
  parseApplicationAnswerDataset,
  parseStoredApplicationAnswer,
  type AnswerVersion,
  type ApplicationAnswerDataset,
  type ApplicationAnswerStore,
  type NewApplicationAnswer,
  type StoredApplicationAnswer,
} from "./application-answer-store.js";
export { answerApplicationQuestion, planApplicationAnswer, type AnswerApplicationQuestionOptions, type AnswerSentence, type ApplicationAnswer } from "./application-answer.js";
export { applicationAnswerSchema, APPLICATION_ANSWER_PROMPT_VERSION, APPLICATION_ANSWER_SCHEMA_VERSION, MAX_ANSWER_SENTENCES, MAX_QUESTION_CHARS } from "./prompts/application-answer.js";
export { explainFit, planExplanation, type EvidenceProblem, type ExplainedStatement, type ExplainFitOptions, type FitExplanation, type StatementStatus, type SuggestedSkill } from "./explain.js";
export { confirmSuggestedSkill, type ConfirmedSkill } from "./confirm-skill.js";
export { EXPLANATION_PROMPT_VERSION, explanationFacts, EXPLANATION_ANSWER_SCHEMA_VERSION, explanationSchema, explanationTextCut, MAX_EXPLANATION_POSTING_CHARS, MAX_SUGGESTED_SKILLS } from "./prompts/explanation.js";
export { generateCv, planCvGeneration, CV_HEADINGS, type CvLanguage, type CvLine, type CvSection, type GenerateCvOptions, type StructuredCv } from "./generate-cv.js";
export { createApplicationWithCv, cvVersionOf, cvVersionStoreOn, CV_VERSION_SCHEMA_VERSION, linkCvVersion, parseCvVersion, parseCvVersionDataset, saveCvVersion, type CvLineRef, type CvVersion, type CvVersionDataset, type CvVersionStore, type CvVersionStoreOptions, type NewCvVersion } from "./cv-versions.js";
export { checkCvEvidence, type CheckCvOptions, type CheckedCv, type CheckedCvLine, type CheckedCvSection, type CvLineAttention, type CvToCheck } from "./cv-evidence.js";
export { CV_ANSWER_SCHEMA_VERSION, CV_PROMPT_VERSION, CV_SECTION_KINDS, cvSchema, MAX_CV_POSTING_CHARS, type CvSectionKind } from "./prompts/cv-generation.js";
export { buildRerankingBatchPrompt, labelOfScore, MATCH_BANDS, MATCH_LABELS, RERANKING_PROMPT_VERSION, type MatchLabel } from "./prompts/reranking.js";
export { checkChunking, chunkText, DEFAULT_CHUNKING, type ChunkingOptions } from "./chunking.js";
export { planEmbedding } from "./embedding-plan.js";
export { chunkVectorKey, DEFAULT_BEST_CHUNKS, providerEmbedder, queryVectorKey, scoreFromChunks, textHash, type ChunkKeyInput, type Embedder, type EmbeddingCacheTelemetry } from "./dense.js";
export { cosineSimilarity, memoryVectorStore, nearestVectors, type VectorEntry, type VectorHit, type VectorSearch, type VectorStore } from "./vector-store.js";
export { checkFusionConstant, DEFAULT_FUSION_CONSTANT, fuseRanks, type FusedPosition } from "./fusion.js";
export { bm25Scores, DEFAULT_BM25_B, DEFAULT_BM25_K1, type Bm25Parameters } from "./bm25.js";
export { buildQuery, DEFAULT_QUERY_BUILDER, QUERY_BUILDERS, type QueryBuilderName, type QueryInput } from "./query-builders.js";
export { tokenize, tokenizeQuery, type TokenLanguage } from "./tokenize.js";
export { jobId, jobSummary, type JobFields } from "./job.js";
export type {
  BoardSupport,
  CompanyRef,
  CredentialSpec,
  ParseContext,
  ParsedPage,
  PostingRef,
  SettingLimit,
  SourceConfig,
  SourcePlugin,
  SourceRequest,
  SourceSettings,
  SourceTerms,
} from "./plugin.js";
export { WORK_MODELS, type JobPosting, type JobSummary, type WorkModel } from "./posting.js";
export { findRegion, genericRegionId, inRegion, parseRegionDefinitions, REGIONS, type RegionDefinition } from "./regions.js";
export { parseSkillSynonyms, quoteSupportsClaim, SKILL_SYNONYMS, unnamedSkills, type SkillSynonymGroup } from "./skill-synonyms.js";
export {
  DEFAULT_DEMOTION_WEIGHT,
  DEMOTION_WEIGHT_MAX,
  findPatternMatches,
  MATCH_BUDGET_MS,
  matchPatterns,
  MAX_MATCH_TEXT,
  MAX_PATTERN_LENGTH,
  MIN_PATTERN_LENGTH,
  parseDemotionPatterns,
  patternProblem,
  type DemotionPattern,
  type PatternMatching,
  type PatternProblem,
  type TextRange,
} from "./demotion-patterns.js";
export { assessPatterns, combinedTotal, MAX_EXCERPTS_PER_PATTERN, MAX_MATCH_EXCERPT_CHARS, PATTERN_PENALTY_CAP, type PatternAssessment, type PatternMatchLine } from "./pattern-penalty.js";
export { matchesRole, matchingRoles, parseRolePresets, ROLE_PRESETS, searchTermsOf, type RolePreset } from "./roles.js";
export { resolveWith, type ResolveOptions } from "./resolve.js";
export { dataQuality, type DataQuality } from "./data-quality.js";
export {
  DEFAULT_MAX_PAGES,
  limitConcurrency,
  runSources,
  type RunConfig,
  type RunOptions,
  type PageOrigin,
  type RunResult,
  type SourceError,
  type SourceState,
  type SourceStatus,
} from "./runner.js";
export { isChoiceOnlySource, searchTermsFor, type SearchSelection } from "./search-terms.js";
export { earliestDate, parseSourceSettings, sourceSettingsProblem } from "./settings.js";
export {
  setupValues,
  startSetup,
  stepSetup,
  type KeyOutcome,
  type KeyStep,
  type AiProviderOutcome,
  type AiSetupOutcome,
  type AiSetupProvider,
  type AiSetupProviderId,
  type AiSetupProviderSpec,
  type SetupEvent,
  type SetupSource,
  type SetupState,
  type TestOutcome,
} from "./setup-flow.js";
export { daysBetween, isDay, today } from "./day.js";
export { SECTION_KINDS, splitSections, type PostingSection, type SectionKind } from "./sections.js";
export { firstPathSegment } from "./url.js";
export { parseXml, xmlChild, xmlChildren, xmlText, type XmlElement } from "./xml.js";
export {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  ERROR_BODY_MAX_BYTES,
  conditionalHeaders,
  fetchTransport,
  type FetchTransportOptions,
  type Transport,
  type TransportRequest,
  type Revalidation,
  type TransportResponse,
  type Validators,
} from "./transport.js";
export { atsKeywordCoverage, checkAtsLayout, type AtsKeywordCoverage, type AtsLayoutReport, type AtsRule, type AtsRuleResult } from "./ats-rules.js";
