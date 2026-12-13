import { JobRadarError } from "./errors.js";
import { schemaProblems, type JsonSchema } from "./json-schema.js";

/** What an adapter can do. Callers check these, never a provider name. */
export interface AiCapabilities {
  /** Answers a prompt with JSON that follows a schema. */
  structuredOutput: boolean;
  /** Accepts a PDF as input of a structured request. */
  pdfInput: boolean;
  embeddings: boolean;
  /** Searches the web and returns citations. */
  webSearch: boolean;
}

/** Tokens a call used, as the provider reports them. */
export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
}

/** A PDF handed to a structured request. */
export interface AiPdfDocument {
  mediaType: "application/pdf";
  base64: string;
}

export interface StructuredRequest {
  model: string;
  prompt: string;
  /**
   * Text that comes before `prompt` and stays the same across many requests (instructions and the profile in a batch
   * run). An adapter marks it as cacheable where its provider supports that (Anthropic's prompt cache) and otherwise
   * sends it ahead of the prompt, where providers with automatic prefix caching can reuse it. A repair request keeps it unchanged.
   */
  cachePrefix?: string;
  schema: JsonSchema;
  /** Needs the `pdfInput` capability. */
  document?: AiPdfDocument;
}

/** The raw answer to a structured request: text that should hold JSON. The core parses and validates it. */
export interface StructuredAnswer {
  text: string;
  /** Token usage as the provider reports it, when it does. */
  usage?: AiUsage;
}

export interface EmbeddingRequest {
  model: string;
  texts: readonly string[];
}

export interface EmbeddingResult {
  /** One vector per text, in the order of the texts. */
  vectors: number[][];
  usage?: AiUsage;
}

export interface WebSearchRequest {
  model: string;
  query: string;
}

export interface Citation {
  url: string;
  title: string;
  /** A quote from the source, in the source's language. Gemini gives no passage of the source: its quote is the span of the answer that the source backs. */
  quote?: string;
}

export interface WebSearchResult {
  text: string;
  citations: Citation[];
  usage?: AiUsage;
  /** How many searches the provider ran, which it charges for on top of the tokens; absent when it reported none. */
  searches?: number;
}

/**
 * One narrow interface to an AI provider. An adapter builds the provider's requests, sends them through the
 * transport it was created with, and parses the responses. It implements the operations its `capabilities`
 * declare; callers go through `generateStructured`, `embed` and `searchWeb`, which check the declaration first.
 */
export interface AiProvider {
  readonly id: string;
  readonly capabilities: AiCapabilities;
  generateStructured?(request: StructuredRequest): Promise<StructuredAnswer>;
  embed?(request: EmbeddingRequest): Promise<EmbeddingResult>;
  searchWeb?(request: WebSearchRequest): Promise<WebSearchResult>;
}

function unsupported(provider: AiProvider, what: string): JobRadarError {
  return new JobRadarError("UNSUPPORTED_CAPABILITY", `The AI provider "${provider.id}" does not support ${what}`);
}

/** Embeds texts. Fails with `UNSUPPORTED_CAPABILITY`, before any request, when the provider has no embeddings. */
export async function embed(provider: AiProvider, request: EmbeddingRequest): Promise<EmbeddingResult> {
  if (!provider.capabilities.embeddings || !provider.embed) throw unsupported(provider, "embeddings");
  const result = await provider.embed(request);
  const [first] = result.vectors;
  if (result.vectors.length !== request.texts.length || result.vectors.some((vector) => vector.length === 0 || vector.length !== first?.length)) {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `The AI provider "${provider.id}" did not return one non-empty vector of equal length per text`);
  }
  return result;
}

/** Searches the web. Fails with `UNSUPPORTED_CAPABILITY`, before any request, when the provider cannot search. */
export async function searchWeb(provider: AiProvider, request: WebSearchRequest): Promise<WebSearchResult> {
  if (!provider.capabilities.webSearch || !provider.searchWeb) throw unsupported(provider, "web search");
  return provider.searchWeb(request);
}

export interface StructuredResult {
  /** Valid against the request's schema; narrow it further before use. */
  value: unknown;
  /** True when the first answer was invalid and the repair attempt produced this one. */
  repaired: boolean;
}

const MAX_PROBLEMS_SHOWN = 10;

/**
 * An extra check of a caller on top of the schema, for rules the schema cannot express. Returns one line per problem,
 * without values from the answer (the lines reach the repair prompt and the error message); empty when valid.
 */
export type AnswerCheck = (value: unknown) => readonly string[];

/** What is wrong with an answer's text: it is not JSON, or the JSON does not follow the schema or the extra check. Empty when valid. */
function checkAnswer(text: string, schema: JsonSchema, check?: AnswerCheck): { value: unknown; problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { value: undefined, problems: ["The answer is not valid JSON"] };
  }
  const problems = schemaProblems(schema, value);
  return { value, problems: problems.length > 0 || !check ? problems : [...check(value)] };
}

function repairPrompt(prompt: string, problems: readonly string[]): string {
  const listed = problems.slice(0, MAX_PROBLEMS_SHOWN).map((problem) => `- ${problem}`).join("\n");
  return `${prompt}\n\nYour previous answer was rejected:\n${listed}\n\nAnswer again with only the JSON, corrected to follow the schema.`;
}

/** What happened to one answer of a structured request. */
export interface StructuredAttempt {
  answer: StructuredAnswer;
  /** False when the answer was not JSON or did not follow the schema. */
  valid: boolean;
}

/**
 * Checks an answer and reports it to `onAttempt`. If the caller's `check` throws, the answer is still reported (as
 * invalid) before the error goes on, so telemetry counts the tokens the provider already charged for.
 */
function observeAnswer(
  answer: StructuredAnswer,
  schema: JsonSchema,
  onAttempt: (attempt: StructuredAttempt) => void,
  check?: AnswerCheck,
): { value: unknown; problems: string[] } {
  let checked: { value: unknown; problems: string[] };
  try {
    checked = checkAnswer(answer.text, schema, check);
  } catch (error) {
    onAttempt({ answer, valid: false });
    throw error;
  }
  onAttempt({ answer, valid: checked.problems.length === 0 });
  return checked;
}

/** Like `generateStructured`, and reports every answer that reached the provider to `onAttempt`, also when the caller's `check` throws on it. */
export async function generateStructuredObserved(
  provider: AiProvider,
  request: StructuredRequest,
  onAttempt: (attempt: StructuredAttempt) => void,
  check?: AnswerCheck,
): Promise<StructuredResult> {
  if (!provider.capabilities.structuredOutput || !provider.generateStructured) throw unsupported(provider, "structured output");
  if (request.document && !provider.capabilities.pdfInput) throw unsupported(provider, "PDF input");

  const firstAnswer = await provider.generateStructured(request);
  const first = observeAnswer(firstAnswer, request.schema, onAttempt, check);
  if (first.problems.length === 0) return { value: first.value, repaired: false };

  const retry = { ...request, prompt: repairPrompt(request.prompt, first.problems) };
  const secondAnswer = await provider.generateStructured(retry);
  const second = observeAnswer(secondAnswer, request.schema, onAttempt, check);
  if (second.problems.length === 0) return { value: second.value, repaired: true };

  const shown = second.problems.slice(0, MAX_PROBLEMS_SHOWN).join("; ");
  throw new JobRadarError("INVALID_MODEL_OUTPUT", `The model's answer did not follow the schema after one repair attempt: ${shown}`);
}

/**
 * Asks for structured output and validates it against the request's schema. An invalid answer gets exactly one
 * repair attempt that names the problems; a second invalid answer fails with `INVALID_MODEL_OUTPUT`.
 * Fails with `UNSUPPORTED_CAPABILITY`, before any request, when the provider cannot do structured output
 * (or PDF input, if the request carries a document). An optional `check` adds rules the schema cannot express;
 * its problems count like schema problems.
 */
export function generateStructured(provider: AiProvider, request: StructuredRequest, check?: AnswerCheck): Promise<StructuredResult> {
  return generateStructuredObserved(provider, request, () => undefined, check);
}
