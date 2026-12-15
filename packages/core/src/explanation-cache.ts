import { textHash } from "./dense.js";
import type { DocumentStore } from "./document-store.js";
import { JobRadarError } from "./errors.js";
import { explainFit, type EvidenceProblem, type ExplainedStatement, type ExplainFitOptions, type FitExplanation, type StatementStatus, type SuggestedSkill } from "./explain.js";
import type { JudgeSkipReason } from "./explanation-judge.js";
import { fieldParser, type Fields } from "./field-parser.js";
import type { AiProvider } from "./ai-provider.js";
import { reportAiCacheHit, type AiTelemetrySink } from "./ai-telemetry.js";
import { explanationPostingText, EXPLANATION_PROMPT_VERSION } from "./prompts/explanation.js";

/** The version of the stored explanation format; raised when the format changes so that older readers refuse newer data. */
export const EXPLANATION_SCHEMA_VERSION = 1;

/**
 * What decides whether a stored explanation can be shown again: the posting, the text the model saw of it, the profile
 * version, the role variant, the prompt version and the model. A change of any part makes the stored verdict unused.
 */
export interface ExplanationCacheKeyInput {
  postingId: string;
  /** `explanationTextHash` of the posting's text. */
  textHash: string;
  /** The profile's version, raised on every change of the profile. */
  profileVersion: number;
  /** The id of the role variant the posting was explained for. */
  variantId: string;
  /** `EXPLANATION_PROMPT_VERSION` at the time of the request. */
  promptVersion: string;
  /** The model that explained the posting. */
  model: string;
}

/**
 * The key of a stored explanation, built like the key of the rerank cache: the parts are length-prefixed, so no two
 * different inputs run together into one key.
 */
export function explanationCacheKey({ postingId, textHash: hash, profileVersion, variantId, promptVersion, model }: ExplanationCacheKeyInput): string {
  const part = (value: string): string => `${value.length}:${value}`;
  return ["explanation", part(postingId), hash, String(profileVersion), part(variantId), part(promptVersion), part(model)].join("|");
}

/** The hash of the text of a posting as the explanation sees it (the start of it, up to the limit), so a posting whose text changes is explained again. */
export function explanationTextHash(postingText: string): string {
  return textHash(explanationPostingText(postingText));
}

/** One stored explanation with the parts of its key; it is also one entry of the backup file. */
export interface StoredExplanation extends ExplanationCacheKeyInput {
  explanation: FitExplanation;
}

/** The stored explanations as one file or one backup section. */
export interface ExplanationDataset {
  schemaVersion: typeof EXPLANATION_SCHEMA_VERSION;
  explanations: StoredExplanation[];
}

const parser = fieldParser("INVALID_EXPLANATION", "explanation data");
const { invalid, objectAt, textAt, schemaVersionAt } = parser;

function wholeNumberAt(where: string, fields: Fields, name: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw invalid(`${where}.${name}`, `expected a whole number from ${min}${max === Number.MAX_SAFE_INTEGER ? " up" : ` to ${max}`}`);
  return value;
}

function listAt(where: string, fields: Fields, name: string): unknown[] {
  const value = fields[name];
  if (!Array.isArray(value)) throw invalid(`${where}.${name}`, "expected a list");
  return value;
}

/** A text the model wrote: the schema it answered to asks for at least one character, so a text of only whitespace is stored as it came. */
function modelTextAt(where: string, fields: Fields, name: string): string {
  return textAt(where, fields, name, { empty: true });
}

function textListAt(where: string, fields: Fields, name: string): string[] {
  return listAt(where, fields, name).map((item, index) => {
    if (typeof item !== "string") throw invalid(`${where}.${name}[${index}]`, "expected a text");
    return item;
  });
}

const JUDGE_SKIP_REASONS: readonly JudgeSkipReason[] = ["off", "not-calibrated", "over-limit"];
const STATUSES: readonly StatementStatus[] = ["supported", "similar", "unsupported", "unchecked"];
const PROBLEMS: readonly EvidenceProblem[] = ["quote-not-in-posting", "fact-not-in-profile", "quote-not-similar", "quote-not-supporting"];

function parseStatement(where: string, value: unknown): ExplainedStatement {
  const fields = objectAt(where, value, ["requirement", "quote", "factId", "factText", "quoteRange", "status", "problems", "note"]);
  const status = STATUSES.find((allowed) => allowed === fields["status"]);
  if (status === undefined) throw invalid(`${where}.status`, `expected one of ${STATUSES.join(", ")}`);
  const problems = listAt(where, fields, "problems").map((item, index) => {
    const problem = PROBLEMS.find((allowed) => allowed === item);
    if (problem === undefined) throw invalid(`${where}.problems[${index}]`, `expected one of ${PROBLEMS.join(", ")}`);
    return problem;
  });
  if ((status === "unsupported") !== (problems.length > 0)) throw invalid(`${where}.problems`, 'expected a problem exactly when the status is "unsupported"');
  const note = fields["note"];
  if (note !== undefined && note !== "not-fully-checked") throw invalid(`${where}.note`, 'expected "not-fully-checked"');
  const range = fields["quoteRange"];
  let quoteRange: ExplainedStatement["quoteRange"];
  if (range !== undefined) {
    const at = `${where}.quoteRange`;
    const rangeFields = objectAt(at, range, ["start", "end"]);
    const start = wholeNumberAt(at, rangeFields, "start", 0);
    const end = wholeNumberAt(at, rangeFields, "end", start + 1);
    quoteRange = { start, end };
  }
  return {
    requirement: modelTextAt(where, fields, "requirement"),
    quote: modelTextAt(where, fields, "quote"),
    factId: modelTextAt(where, fields, "factId"),
    ...(fields["factText"] === undefined ? {} : { factText: modelTextAt(where, fields, "factText") }),
    ...(quoteRange === undefined ? {} : { quoteRange }),
    status,
    problems,
    ...(note === undefined ? {} : { note }),
  };
}

function parseStatements(where: string, fields: Fields, name: string): ExplainedStatement[] {
  return listAt(where, fields, name).map((item, index) => parseStatement(`${where}.${name}[${index}]`, item));
}

function parseSuggestedSkill(where: string, value: unknown): SuggestedSkill {
  const fields = objectAt(where, value, ["skill", "reason", "quote", "quoteRange", "quoteInPosting"]);
  const quoteInPosting = fields["quoteInPosting"];
  if (typeof quoteInPosting !== "boolean") throw invalid(`${where}.quoteInPosting`, "expected true or false");
  const range = fields["quoteRange"];
  if (quoteInPosting !== (range !== undefined)) throw invalid(`${where}.quoteRange`, "expected a range exactly when the quote is in the posting");
  let quoteRange: SuggestedSkill["quoteRange"];
  if (range !== undefined) {
    const at = `${where}.quoteRange`;
    const rangeFields = objectAt(at, range, ["start", "end"]);
    const start = wholeNumberAt(at, rangeFields, "start", 0);
    quoteRange = { start, end: wholeNumberAt(at, rangeFields, "end", start + 1) };
  }
  return { skill: textAt(where, fields, "skill"), reason: modelTextAt(where, fields, "reason"), quote: modelTextAt(where, fields, "quote"), ...(quoteRange === undefined ? {} : { quoteRange }), quoteInPosting };
}

/** An explanation from untrusted data (a stored entry, a backup file). Throws `INVALID_EXPLANATION` with a message that names the field at fault. */
export function parseFitExplanation(value: unknown, where = "explanation"): FitExplanation {
  const fields = objectAt(where, value, ["mustHavesMet", "mustHavesMissing", "niceToHavesMet", "niceToHavesMissing", "suggestedSkills", "impression", "score", "promptVersion", "model", "textCut", "usage", "judge"]);
  const textCut = fields["textCut"];
  if (typeof textCut !== "boolean") throw invalid(`${where}.textCut`, "expected true or false");
  let usage: FitExplanation["usage"];
  if (fields["usage"] !== undefined) {
    const at = `${where}.usage`;
    const usageFields = objectAt(at, fields["usage"], ["inputTokens", "outputTokens"]);
    usage = { inputTokens: wholeNumberAt(at, usageFields, "inputTokens", 0), outputTokens: wholeNumberAt(at, usageFields, "outputTokens", 0) };
  }
  let judge: FitExplanation["judge"];
  if (fields["judge"] !== undefined) {
    const at = `${where}.judge`;
    const judgeFields = objectAt(at, fields["judge"], ["outcome", "reason", "model", "code"]);
    const outcome = judgeFields["outcome"];
    if (outcome === "skipped") {
      const reason = JUDGE_SKIP_REASONS.find((allowed) => allowed === judgeFields["reason"]);
      if (reason === undefined) throw invalid(`${at}.reason`, `expected one of ${JUDGE_SKIP_REASONS.join(", ")}`);
      judge = { outcome, reason };
    } else if (outcome === "judged") judge = { outcome, model: textAt(at, judgeFields, "model") };
    else if (outcome === "failed") judge = { outcome, model: textAt(at, judgeFields, "model"), code: textAt(at, judgeFields, "code") };
    else throw invalid(`${at}.outcome`, "expected skipped, judged or failed");
  }
  return {
    mustHavesMet: parseStatements(where, fields, "mustHavesMet"),
    mustHavesMissing: textListAt(where, fields, "mustHavesMissing"),
    niceToHavesMet: parseStatements(where, fields, "niceToHavesMet"),
    niceToHavesMissing: textListAt(where, fields, "niceToHavesMissing"),
    // An explanation stored before suggestions existed has none.
    suggestedSkills: fields["suggestedSkills"] === undefined ? [] : listAt(where, fields, "suggestedSkills").map((item, index) => parseSuggestedSkill(`${where}.suggestedSkills[${index}]`, item)),
    impression: modelTextAt(where, fields, "impression"),
    score: wholeNumberAt(where, fields, "score", 0, 100),
    promptVersion: textAt(where, fields, "promptVersion"),
    model: textAt(where, fields, "model"),
    textCut,
    ...(usage ? { usage } : {}),
    ...(judge ? { judge } : {}),
  };
}

function parseStored(where: string, value: unknown): StoredExplanation {
  const fields = objectAt(where, value, ["postingId", "textHash", "profileVersion", "variantId", "promptVersion", "model", "explanation"]);
  const explanation = parseFitExplanation(fields["explanation"], `${where}.explanation`);
  const stored = {
    postingId: textAt(where, fields, "postingId"),
    textHash: textAt(where, fields, "textHash"),
    profileVersion: wholeNumberAt(where, fields, "profileVersion", 1),
    variantId: textAt(where, fields, "variantId"),
    promptVersion: textAt(where, fields, "promptVersion"),
    model: textAt(where, fields, "model"),
    explanation,
  };
  // An explanation that says another model or prompt than its key does would be shown as the answer of the wrong one.
  if (explanation.model !== stored.model) throw invalid(`${where}.explanation.model`, `expected the model of the key, ${stored.model}`);
  if (explanation.promptVersion !== stored.promptVersion) throw invalid(`${where}.explanation.promptVersion`, `expected the prompt version of the key, ${stored.promptVersion}`);
  return stored;
}

/** The stored explanations from untrusted data (a backup file). Throws `INVALID_EXPLANATION` that names the field at fault, also for a key given twice. */
export function parseExplanationDataset(value: unknown): ExplanationDataset {
  const fields = objectAt("explanations", value, ["schemaVersion", "explanations"]);
  schemaVersionAt("explanations", fields, EXPLANATION_SCHEMA_VERSION);
  const seen = new Set<string>();
  const explanations = listAt("explanations", fields, "explanations").map((item, index) => {
    const at = `explanations.explanations[${index}]`;
    const stored = parseStored(at, item);
    const key = explanationCacheKey(stored);
    if (seen.has(key)) throw invalid(at, "a second explanation for the same posting, text, profile version, variant, prompt version and model");
    seen.add(key);
    return stored;
  });
  return { schemaVersion: EXPLANATION_SCHEMA_VERSION, explanations };
}

/**
 * Where finished explanations are kept, so that a posting is shown again without a call. An entry is found only by the
 * exact key; a stored value that cannot be read counts as none. Rejects with a `JobRadarError` when the storage fails.
 */
export interface ExplanationStore {
  /** The explanation stored for the key, or undefined when there is none. */
  get(key: ExplanationCacheKeyInput): Promise<FitExplanation | undefined>;
  /** Stores the explanation under the key; one under the same key is replaced. The explanation must be the answer of the key's model and prompt version (`INVALID_EXPLANATION` otherwise). */
  put(entry: StoredExplanation): Promise<void>;
  /** Every stored explanation: what a backup writes. A stored value that cannot be read is left out. */
  dataset(): Promise<ExplanationDataset>;
  /** Replaces the stored explanations with those of `dataset`, which is checked first: an invalid one rejects with `INVALID_EXPLANATION` and nothing changes. */
  replaceDataset(dataset: ExplanationDataset): Promise<void>;
}

/** The explanation store on a document store; each explanation is one document under its key, so that storing one never rewrites the others. */
export function explanationStoreOn(documents: DocumentStore): ExplanationStore {
  const documentId = (key: ExplanationCacheKeyInput) => encodeURIComponent(explanationCacheKey(key));
  /** The entry a document holds, or undefined when it holds no valid entry or one for another key. */
  const read = (stored: unknown, id: string): StoredExplanation | undefined => {
    try {
      const entry = parseStored("explanation", stored);
      return documentId(entry) === id ? entry : undefined;
    } catch (error) {
      if (error instanceof JobRadarError && error.code === "INVALID_EXPLANATION") return undefined;
      throw error;
    }
  };
  // Writes run one after another, so two quick changes never read the same old state.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    async get(key) {
      const id = documentId(key);
      const stored = await documents.get(id);
      return stored === undefined ? undefined : read(stored, id)?.explanation;
    },
    put: (entry) =>
      enqueue(async () => {
        const checked = parseStored("explanation", entry);
        await documents.put(documentId(checked), checked);
      }),
    async dataset() {
      const explanations: StoredExplanation[] = [];
      for (const id of await documents.ids()) {
        const stored = await documents.get(id);
        const entry = stored === undefined ? undefined : read(stored, id);
        if (entry) explanations.push(entry);
      }
      return { schemaVersion: EXPLANATION_SCHEMA_VERSION, explanations };
    },
    replaceDataset: (dataset) =>
      enqueue(async () => {
        const checked = parseExplanationDataset(dataset);
        const keep = new Set<string>();
        for (const entry of checked.explanations) {
          keep.add(documentId(entry));
          await documents.put(documentId(entry), entry);
        }
        for (const id of await documents.ids()) if (!keep.has(id)) await documents.remove(id);
      }),
  };
}

/** Where `explainFitCached` looks for and keeps explanations, and what of the key it cannot read from the options. */
export interface ExplanationCacheOptions {
  store: ExplanationStore;
  /** The id of the posting being explained. */
  postingId: string;
  /** The profile's `profileVersion`; a raised version makes every stored explanation unused. */
  profileVersion: number;
  /** Where a stored explanation that answers is reported as a cache hit (zero cost, task `explanation`), and the id of the provider the explanation task runs on; without it nothing is reported. */
  telemetry?: { sink: AiTelemetrySink; provider: string };
}

/** The key parts of the explanation these options would ask for now. */
export function explanationKeyFor(cache: Pick<ExplanationCacheOptions, "postingId" | "profileVersion">, options: Pick<ExplainFitOptions, "model" | "variant" | "posting">): ExplanationCacheKeyInput {
  return {
    postingId: cache.postingId,
    textHash: explanationTextHash(options.posting.text),
    profileVersion: cache.profileVersion,
    variantId: options.variant.id,
    promptVersion: EXPLANATION_PROMPT_VERSION,
    model: options.model,
  };
}

/** The stored explanation for these options, or undefined when there is none or the store cannot be read. Makes no provider call; one that is found is reported as a cache hit when the cache has `telemetry`. */
export async function storedExplanation(cache: ExplanationCacheOptions, options: Pick<ExplainFitOptions, "model" | "variant" | "posting">): Promise<FitExplanation | undefined> {
  let found: FitExplanation | undefined;
  try {
    found = await cache.store.get(explanationKeyFor(cache, options));
  } catch {
    return undefined;
  }
  if (found && cache.telemetry) {
    reportAiCacheHit(cache.telemetry.sink, { provider: cache.telemetry.provider, operation: "structured", model: options.model, task: "explanation", promptVersion: EXPLANATION_PROMPT_VERSION });
  }
  return found;
}

/** A stored explanation found by everything but the profile version, and the version it was made for. */
export interface EarlierExplanation {
  explanation: FitExplanation;
  profileVersion: number;
}

/**
 * The stored explanation of the same posting text, variant, prompt version and model made for the newest profile version,
 * whatever that is, or undefined when there is none or the store cannot be read. It is what a profile change left behind:
 * the caller must show it as out of date. Makes no provider call and reports no cache hit.
 */
export async function latestStoredExplanation(cache: ExplanationCacheOptions, options: Pick<ExplainFitOptions, "model" | "variant" | "posting">): Promise<EarlierExplanation | undefined> {
  const wanted = explanationKeyFor(cache, options);
  let latest: EarlierExplanation | undefined;
  try {
    for (const entry of (await cache.store.dataset()).explanations) {
      const same = entry.postingId === wanted.postingId && entry.textHash === wanted.textHash && entry.variantId === wanted.variantId && entry.promptVersion === wanted.promptVersion && entry.model === wanted.model;
      if (same && (latest === undefined || entry.profileVersion > latest.profileVersion)) latest = { explanation: entry.explanation, profileVersion: entry.profileVersion };
    }
  } catch {
    return undefined;
  }
  return latest;
}

/** An explanation, and whether it came from the store. */
export interface CachedExplanation {
  explanation: FitExplanation;
  /** True when the stored explanation was used and no provider call was made. */
  cached: boolean;
  /** True when the new explanation could not be stored, so the next visit asks again. */
  cacheFailed?: true;
}

/**
 * The stored explanation for the options when there is one (no provider call), otherwise `explainFit`, whose result is
 * stored. A store that cannot be read counts as empty; one that cannot be written keeps the verdict from the user.
 */
export async function explainFitCached(provider: AiProvider, options: ExplainFitOptions, cache: ExplanationCacheOptions): Promise<CachedExplanation> {
  const found = await storedExplanation(cache, options);
  if (found) return { explanation: found, cached: true };
  const explanation = await explainFit(provider, options);
  try {
    await cache.store.put({ ...explanationKeyFor(cache, options), explanation });
  } catch {
    return { explanation, cached: false, cacheFailed: true };
  }
  return { explanation, cached: false };
}
