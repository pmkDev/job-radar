import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { searchWeb, type AiProvider, type AiUsage, type Citation } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { namesCompany } from "./company-identity.js";
import { today } from "./day.js";
import { assessRisk, growthSignal, LEGAL_DISPUTE_KINDS, type LegalDisputeKind, type ResearchCitation, type RiskSignal } from "./employer-risk.js";
import { JobRadarError } from "./errors.js";
import { openPositionTrend, type OpenPositionEntry } from "./open-positions.js";
import {
  buildDisputeQuery,
  buildResearchQuery,
  DISPUTE_FINDINGS,
  EMPLOYER_RESEARCH_PROMPT_VERSION,
  queryCompanyName,
  readResearchLabel,
  researchLabels,
  RESEARCHED_SIGNAL_IDS,
  type DisputeFinding,
  type ResearchedSignalId,
} from "./prompts/employer-research.js";

/** Why a researched signal is unknown: the search found nothing (`not-found`), the answer named no usable source (`no-citation`), or the answer was not in the asked format (`unclear-answer`). */
export const UNKNOWN_REASONS = ["not-found", "no-citation", "unclear-answer"] as const;
export type UnknownReason = (typeof UNKNOWN_REASONS)[number];

/** One researched signal: known with its finding and the source the provider cited for it, or unknown. A finding is never kept without its source. */
export type EmployerSignal =
  | { id: ResearchedSignalId; state: "unknown"; reason: UnknownReason }
  | { id: ResearchedSignalId; state: "known"; finding: string; citation: ResearchCitation };

/**
 * What the search for one kind of legal dispute found: a dispute or a statement that there is none, each with the source the
 * provider cited, or unknown. A dispute without a source is unknown and never costs anything.
 */
export type DisputeSignal =
  | { kind: LegalDisputeKind; state: "unknown"; reason: UnknownReason }
  | { kind: LegalDisputeKind; state: "known"; finding: DisputeFinding; citation: ResearchCitation };

/** The result of researching one employer. */
export interface EmployerAssessment {
  company: string;
  /** The researched signals in the order of `RESEARCHED_SIGNAL_IDS`. */
  signals: EmployerSignal[];
  /** The legal disputes, one entry for each kind in the order of `LEGAL_DISPUTE_KINDS`; empty only for a result kept for an older prompt version, which the cache does not offer. */
  disputes: DisputeSignal[];
  /** Every known signal as the risk penalty takes it: the growth signal of the posting-count history, when it is long enough, and the researched ones. A result read back from the research cache has the researched ones only: the growth signal is always the history's of today. */
  riskSignals: RiskSignal[];
  /** Percent of the fit the known signals take off (`assessRisk` with the default weights), a whole number from 0 to the cap; for a result read back from the research cache, what the researched signals take off. */
  penalty: number;
  /** `YYYY-MM-DD`: the day job-radar made the research. */
  researchedOn: string;
  promptVersion: string;
  model: string;
  /** The tokens of every search that reported them. */
  usage?: AiUsage;
}

export interface EmployerResearchOptions {
  model: string;
  /** The company's name as the posting gives it. */
  company: string;
}

export interface AssessEmployerOptions extends EmployerResearchOptions {
  /** The open positions on the company's board over time (`OpenPositionStore.entries`); feeds the growth signal. */
  history: readonly OpenPositionEntry[];
  /** The clock, in milliseconds; the retrieval dates are read from it at call time. Defaults to the system clock. */
  now?: () => number;
}

function companyName(company: string): string {
  const name = queryCompanyName(company);
  if (name === "" || !namesCompany(name)) throw new JobRadarError("INVALID_OPTION", "The company needs a name to be researched");
  return name;
}

/** Characters one search sends and gets back: the query, and the search results the model reads, which are far longer. An upper bound, not a forecast. */
const SEARCH_INPUT_CHARS = 30_000;
/** Characters of an answer: a label and a few sentences. */
const SEARCH_OUTPUT_CHARS = 3_000;

/**
 * Plans the research of one company for the cost guard: one search call per researched signal and per kind of legal dispute, each with the most searches
 * the adapter may run. The caller asks the user when the plan needs confirmation, and makes no request when the user declines
 * or the task is switched off. Fails with `INVALID_OPTION` like `assessEmployer`.
 */
export function planEmployerResearch(setting: AiTaskSetting, options: Omit<EmployerResearchOptions, "model">): BulkOperationPlan {
  const name = companyName(options.company);
  const query = buildResearchQuery("size", name, "2000-01-01");
  return planBulkOperation(setting, { task: "research", calls: RESEARCHED_SIGNAL_IDS.length + LEGAL_DISPUTE_KINDS.length, inputCharsPerCall: query.length + SEARCH_INPUT_CHARS, outputCharsPerCall: SEARCH_OUTPUT_CHARS });
}

const MAX_QUOTE_CHARS = 600;

/** The first citation that names a web page (an http or https URL) and quotes it; a citation without either cannot back a signal. */
function usableCitation(citations: readonly Citation[], retrievedOn: string): ResearchCitation | undefined {
  for (const { url, title, quote } of citations) {
    const link = url.trim();
    const text = quote?.replace(/\s+/g, " ").trim() ?? "";
    if (link === "" || text === "") continue;
    try {
      const { protocol } = new URL(link);
      if (protocol !== "http:" && protocol !== "https:") continue;
    } catch {
      continue;
    }
    return { url: link, title: title.trim() || link, quote: text.length > MAX_QUOTE_CHARS ? `${text.slice(0, MAX_QUOTE_CHARS)}…` : text, retrievedOn };
  }
  return undefined;
}

type Judged = { state: "unknown"; reason: UnknownReason } | { state: "known"; finding: string; citation: ResearchCitation };

/** Reads an answer: its label must be one of `labels` and a usable citation must back it, else the answer is unknown. */
function judge(labels: readonly string[], text: string, citations: readonly Citation[], retrievedOn: string): Judged {
  const label = readResearchLabel(text);
  if (label === undefined) return { state: "unknown", reason: "unclear-answer" };
  if (label === "unknown") return { state: "unknown", reason: "not-found" };
  if (!labels.includes(label)) return { state: "unknown", reason: "unclear-answer" };
  const citation = usableCitation(citations, retrievedOn);
  return citation ? { state: "known", finding: label, citation } : { state: "unknown", reason: "no-citation" };
}

function signalOf(id: ResearchedSignalId, text: string, citations: readonly Citation[], retrievedOn: string): EmployerSignal {
  return { id, ...judge(researchLabels(id), text, citations, retrievedOn) } as EmployerSignal;
}

function disputeOf(kind: LegalDisputeKind, text: string, citations: readonly Citation[], retrievedOn: string): DisputeSignal {
  return { kind, ...judge(DISPUTE_FINDINGS, text, citations, retrievedOn) } as DisputeSignal;
}

/**
 * The researched signals that are known, as the risk penalty takes them. Each legal dispute that was found is one legal
 * signal of its kind; when none was found and all four kinds have a cited statement that there is none, the legal signal is
 * known as `none`; otherwise it is unknown, which costs nothing but is counted.
 */
export function researchRiskSignals(signals: readonly EmployerSignal[], disputes: readonly DisputeSignal[] = []): RiskSignal[] {
  const researched = signals.flatMap((signal): RiskSignal[] =>
    signal.state === "known" ? [{ id: signal.id, finding: signal.finding, source: { kind: "research", ...signal.citation } } as RiskSignal] : [],
  );
  const found = disputes.flatMap((dispute): RiskSignal[] =>
    dispute.state === "known" && dispute.finding === "dispute" ? [{ id: "legal", finding: dispute.kind, source: { kind: "research", ...dispute.citation } }] : [],
  );
  if (found.length > 0) return [...researched, ...found];
  const cleared = disputes.length === LEGAL_DISPUTE_KINDS.length && disputes.every((dispute) => dispute.state === "known" && dispute.finding === "none");
  const first = disputes[0];
  return cleared && first?.state === "known" ? [...researched, { id: "legal", finding: "none", source: { kind: "research", ...first.citation } }] : researched;
}

/**
 * Researches one employer: one web search per signal (company size, funding and financial situation, layoffs in the last 24
 * months, the employer rating) and one per kind of legal dispute (customers, employees, competitors, authorities), each answered with a label and
 * backed by the source the provider cited. A signal or dispute whose answer has no label, no citation, or a citation without a
 * web address or without quoted text is unknown, never guessed, and a dispute without a source never costs anything. The retrieval date of a
 * source is read from the clock when its search returns. The growth signal comes from `history`, free and deterministic; the
 * penalty is what the known signals cost. The searches run one after another; a provider failure (a `JobRadarError`, for
 * example `UNSUPPORTED_CAPABILITY` before any request when the provider cannot search) ends the research with that error.
 * Nothing but the company's name is sent. The rating is read like every other signal: from the provider's citation alone; job-radar
 * itself makes no request to a rating site, and a rating the answer mentions without a usable citation is unknown.
 */
export async function assessEmployer(provider: AiProvider, options: AssessEmployerOptions): Promise<EmployerAssessment> {
  const { model, history } = options;
  const now = options.now ?? Date.now;
  const name = companyName(options.company);
  const signals: EmployerSignal[] = [];
  let usage: AiUsage | undefined;
  for (const id of RESEARCHED_SIGNAL_IDS) {
    const result = await searchWeb(provider, { model, query: buildResearchQuery(id, name, today(now())) });
    if (result.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + result.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + result.usage.outputTokens };
    signals.push(signalOf(id, result.text, result.citations, today(now())));
  }
  const disputes: DisputeSignal[] = [];
  for (const kind of LEGAL_DISPUTE_KINDS) {
    const result = await searchWeb(provider, { model, query: buildDisputeQuery(kind, name, today(now())) });
    if (result.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + result.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + result.usage.outputTokens };
    disputes.push(disputeOf(kind, result.text, result.citations, today(now())));
  }
  const day = today(now());
  const growth = growthSignal(openPositionTrend(history, day));
  const riskSignals = [...(growth ? [growth] : []), ...researchRiskSignals(signals, disputes)];
  return {
    company: name,
    signals,
    disputes,
    riskSignals,
    penalty: assessRisk(100, riskSignals).penalty,
    researchedOn: day,
    promptVersion: EMPLOYER_RESEARCH_PROMPT_VERSION,
    model,
    ...(usage ? { usage } : {}),
  };
}
