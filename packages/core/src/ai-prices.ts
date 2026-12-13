/**
 * The versioned price table and the cost estimate. Prices are list prices in USD per million tokens, taken from
 * the providers' pricing pages. Change the prices only together with `AI_PRICE_TABLE_VERSION`, so that an
 * estimate says which table it came from.
 */

/** The date the prices were last checked against the providers' pricing pages. */
export const AI_PRICE_TABLE_VERSION = "2026-12-13.2";

export interface ModelPrice {
  /** USD per million input tokens. */
  inputPerMillion: number;
  /** USD per million output tokens; 0 for embedding models, which produce none. */
  outputPerMillion: number;
  /** Replaces the prices for the whole call when its prompt has more tokens than this. */
  longPrompt?: { aboveTokens: number; inputPerMillion: number; outputPerMillion: number };
}

/** Models by their pinned id. A model that is not here has no known price. Local (Ollama) models are listed with price 0: they run on the user's machine. */
export const AI_PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-fable-5-2": { inputPerMillion: 8, outputPerMillion: 40 },
  "claude-opus-5-5": { inputPerMillion: 4, outputPerMillion: 20 },
  "claude-sonnet-5-5": { inputPerMillion: 2, outputPerMillion: 10 },
  "claude-haiku-5-5": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    longPrompt: { aboveTokens: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5 },
  },
  "gemini-3.5-flash": { inputPerMillion: 1.5, outputPerMillion: 9 },
  "gemini-3.1-flash-lite": { inputPerMillion: 0.25, outputPerMillion: 1.5 },
  "gemini-3-flash-preview": { inputPerMillion: 0.5, outputPerMillion: 3 },
  "gemini-3.1-pro-preview": {
    inputPerMillion: 2,
    outputPerMillion: 12,
    longPrompt: { aboveTokens: 200_000, inputPerMillion: 4, outputPerMillion: 18 },
  },
  "gemini-2.5-pro": {
    inputPerMillion: 1.25,
    outputPerMillion: 10,
    longPrompt: { aboveTokens: 200_000, inputPerMillion: 2.5, outputPerMillion: 15 },
  },
  "gemini-2.5-flash": { inputPerMillion: 0.3, outputPerMillion: 2.5 },
  "gemini-2.5-flash-lite": { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  "gemini-embedding-2": { inputPerMillion: 0.2, outputPerMillion: 0 },
  "gemini-embedding-001": { inputPerMillion: 0.15, outputPerMillion: 0 },
  // OpenAI's cheapest current text model. Checked 2026-12-12 against the price aggregator benchlm.ai/openai/api-pricing,
  // not against openai.com (blocked where this was written): the owner to confirm the id and the price.
  "gpt-6-luna": { inputPerMillion: 0.1, outputPerMillion: 0.5 },
  "qwen3:14b": { inputPerMillion: 0, outputPerMillion: 0 },
  "nomic-embed-text:v1.5": { inputPerMillion: 0, outputPerMillion: 0 },
};

/**
 * USD per web search a provider charges on top of the tokens, by provider id. Anthropic: 10 USD per 1,000 searches.
 * Gemini: 14 USD per 1,000 search queries of Google Search grounding after 5,000 free per month, the price of the
 * Gemini 3+ models the presets pin (source: ai.google.dev/gemini-api/docs/google-search, checked 2026-12-13) (Gemini 2.5 models bill 35 USD per 1,000 grounded prompts instead, which this per-search figure bounds from
 * above for the five searches of a call). A provider that is not here has no known search price.
 */
export const WEB_SEARCH_PRICES: Readonly<Record<string, number>> = { anthropic: 0.01, gemini: 0.014 };

/** The USD one web search costs with this provider on top of the tokens, or undefined when the table has no price for it. */
export function webSearchUsdPerSearch(provider: string): number | undefined {
  return Object.hasOwn(WEB_SEARCH_PRICES, provider) ? WEB_SEARCH_PRICES[provider] : undefined;
}

/** Searches one web search call may run at most; the Anthropic adapter's default limit and the guide's upper bound. */
export const DEFAULT_SEARCHES_PER_CALL = 5;

/** A rough average for mixed English and German text; the estimate is a planning figure, not a bill. */
const CHARS_PER_TOKEN = 3.5;

export interface CostEstimateRequest {
  model: string;
  /** Characters sent: prompt, schema and any text the call carries. */
  inputChars: number;
  /** Characters expected back; 0 for embeddings. */
  outputChars: number;
}

export interface TokenEstimate {
  inputTokens: number;
  outputTokens: number;
}

export type CostEstimate =
  | { status: "priced"; model: string; tokens: TokenEstimate; costUsd: number; priceTableVersion: string }
  /** No price in the table: the cost is unknown, which is not the same as free. */
  | { status: "unknown-model"; model: string; tokens: TokenEstimate; priceTableVersion: string };

function tokensFor(chars: number): number {
  return Number.isFinite(chars) ? Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN) : 0;
}

/** The cost in USD of a call with these tokens, or undefined when the model has no price in the table (unknown, not free). Local models cost 0. */
export function costOfTokens(model: string, tokens: TokenEstimate): number | undefined {
  const price = Object.hasOwn(AI_PRICES, model) ? AI_PRICES[model] : undefined;
  if (!price) return undefined;
  const rates = price.longPrompt && tokens.inputTokens > price.longPrompt.aboveTokens ? price.longPrompt : price;
  return (tokens.inputTokens * rates.inputPerMillion + tokens.outputTokens * rates.outputPerMillion) / 1_000_000;
}

/** Estimates tokens and cost from text lengths. Deterministic: the same inputs and table give the same result. */
export function estimateAiCost(request: CostEstimateRequest): CostEstimate {
  const tokens: TokenEstimate = { inputTokens: tokensFor(request.inputChars), outputTokens: tokensFor(request.outputChars) };
  const costUsd = costOfTokens(request.model, tokens);
  if (costUsd === undefined) return { status: "unknown-model", model: request.model, tokens, priceTableVersion: AI_PRICE_TABLE_VERSION };
  return { status: "priced", model: request.model, tokens, costUsd, priceTableVersion: AI_PRICE_TABLE_VERSION };
}
