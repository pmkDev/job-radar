import { JobRadarError } from "./errors.js";
import type { OpenPositionTrend } from "./open-positions.js";

/** The most the employer risk takes off a fit, in percent: risk demotes a posting and never excludes it. */
export const RISK_PENALTY_CAP = 30;

/** The size classes of a company by number of employees, the smallest first. */
export const SIZE_CLASSES = ["under-50", "50-250", "250-1000", "over-1000"] as const;
export type SizeClass = (typeof SIZE_CLASSES)[number];

/** The size class whose weights apply while the company's size is unknown. */
export const DEFAULT_SIZE_CLASS: SizeClass = "50-250";

/** The kinds of legal dispute, by the party the company is in dispute with. */
export const LEGAL_DISPUTE_KINDS = ["customers", "employees", "competitors", "authorities"] as const;
export type LegalDisputeKind = (typeof LEGAL_DISPUTE_KINDS)[number];

/** What a signal can find. A finding that is not in `RISK_PENALTY_KEYS` (`sound`, `stable`, ...) is known and carries no risk. */
export const RISK_FINDINGS = {
  size: SIZE_CLASSES,
  funding: ["strained", "sound"],
  legal: [...LEGAL_DISPUTE_KINDS, "none"],
  layoffs: ["recent", "none"],
  rating: ["low", "fine"],
  growth: ["shrinking", "stable", "growing"],
} as const;

/** The signals the penalty is built from, in the order the explanation lists them. */
export const RISK_SIGNAL_IDS = ["size", "funding", "legal", "layoffs", "rating", "growth"] as const;
export type RiskSignalId = (typeof RISK_SIGNAL_IDS)[number];

type FindingOf = { [Id in RiskSignalId]: (typeof RISK_FINDINGS)[Id][number] };

/** What the provider cited for a researched signal, and when job-radar retrieved it: the link, the quoted text, the day (`YYYY-MM-DD`). */
export interface ResearchCitation {
  url: string;
  title: string;
  quote: string;
  retrievedOn: string;
}

/**
 * Where a known signal comes from: the app's own record of the open positions on the company's board, or a source the AI
 * provider's web search cited for the signal.
 */
export type RiskSource = { kind: "open-positions"; open: number; earlier: number; daysEarlier: number } | ({ kind: "research" } & ResearchCitation);

/** A known signal: what was found, and its source. A signal that is not given is unknown. The legal signal is given once for each kind of dispute that was found (or once as `none`, never together with a kind). The size finding picks the weight row and has no penalty of its own. */
export type RiskSignal = { [Id in RiskSignalId]: { id: Id; finding: FindingOf[Id]; source: RiskSource } }[RiskSignalId];

/** The findings that cost points, as `<signal>.<finding>`. */
export const RISK_PENALTY_KEYS = ["growth.shrinking", "funding.strained", "legal.customers", "legal.employees", "legal.competitors", "legal.authorities", "layoffs.recent", "rating.low"] as const;
export type RiskPenaltyKey = (typeof RISK_PENALTY_KEYS)[number];

/** The points (percent of the fit) each penalising finding costs. */
export type RiskWeights = Record<RiskPenaltyKey, number>;

/** One row of the weight table: the weights for a size class, or for `unknown` while the size is not known. */
export interface RiskWeightRow {
  size: SizeClass | "unknown";
  weights: RiskWeights;
}

const SMALL: RiskWeights = { "growth.shrinking": 12, "funding.strained": 15, "legal.customers": 10, "legal.employees": 12, "legal.competitors": 6, "legal.authorities": 12, "layoffs.recent": 12, "rating.low": 6 };
const MID: RiskWeights = { "growth.shrinking": 10, "funding.strained": 12, "legal.customers": 8, "legal.employees": 10, "legal.competitors": 5, "legal.authorities": 10, "layoffs.recent": 10, "rating.low": 5 };
const LARGE: RiskWeights = { "growth.shrinking": 8, "funding.strained": 10, "legal.customers": 6, "legal.employees": 8, "legal.competitors": 4, "legal.authorities": 8, "layoffs.recent": 8, "rating.low": 4 };
const HUGE: RiskWeights = { "growth.shrinking": 5, "funding.strained": 6, "legal.customers": 3, "legal.employees": 4, "legal.competitors": 2, "legal.authorities": 6, "layoffs.recent": 5, "rating.low": 3 };

/**
 * The default weight table: the same finding weighs less the larger the company (a lawsuit at a corporation weighs less than
 * at a ten-person startup). The `unknown` row is the default while the size is not known and equals the class 50 to 250.
 */
export const RISK_WEIGHTS: readonly RiskWeightRow[] = [
  { size: "under-50", weights: SMALL },
  { size: "50-250", weights: MID },
  { size: "250-1000", weights: LARGE },
  { size: "over-1000", weights: HUGE },
  { size: "unknown", weights: MID },
];

function invalid(where: string, detail: string): JobRadarError {
  return new JobRadarError("INVALID_OPTION", `Invalid risk weights: ${where}: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A weight table from untrusted data. Every size class and `unknown` appears exactly once, every row names exactly the
 * penalising findings with a whole number of points from 0 to the cap, and the `unknown` row equals the class 50 to 250.
 * Throws `INVALID_OPTION` that names the row and key at fault.
 */
export function parseRiskWeights(input: unknown): RiskWeightRow[] {
  if (!Array.isArray(input)) throw invalid("table", "expected a list of rows");
  const sizes: readonly string[] = [...SIZE_CLASSES, "unknown"];
  const rows = new Map<string, RiskWeights>();
  input.forEach((item, index) => {
    const at = `row ${index}`;
    if (!isRecord(item)) throw invalid(at, "expected an object");
    const { size, weights } = item;
    if (typeof size !== "string" || !sizes.includes(size)) throw invalid(`${at}.size`, `expected one of ${sizes.join(", ")}`);
    if (rows.has(size)) throw invalid(size, "a second row for this size");
    if (!isRecord(weights)) throw invalid(`${size}.weights`, "expected an object");
    for (const key of Object.keys(weights)) if (!(RISK_PENALTY_KEYS as readonly string[]).includes(key)) throw invalid(`${size}.${key}`, "unknown finding");
    const checked = {} as RiskWeights;
    for (const key of RISK_PENALTY_KEYS) {
      const weight = weights[key];
      if (typeof weight !== "number" || !Number.isInteger(weight) || weight < 0 || weight > RISK_PENALTY_CAP) {
        throw invalid(`${size}.${key}`, `expected a whole number of points from 0 to ${RISK_PENALTY_CAP}`);
      }
      checked[key] = weight;
    }
    rows.set(size, checked);
  });
  for (const size of sizes) if (!rows.has(size)) throw invalid(size, "missing row");
  const assumed = rows.get(DEFAULT_SIZE_CLASS)!;
  const unknown = rows.get("unknown")!;
  for (const key of RISK_PENALTY_KEYS) if (unknown[key] !== assumed[key]) throw invalid(`unknown.${key}`, `the unknown row must equal the class ${DEFAULT_SIZE_CLASS}`);
  return sizes.map((size) => ({ size: size as RiskWeightRow["size"], weights: rows.get(size)! }));
}

/** One dispute of the legal signal: its kind, its source and the points it costs before the cap. */
export interface RiskDisputeLine {
  kind: LegalDisputeKind;
  source: RiskSource;
  penalty: number;
}

/**
 * One signal in an assessment: known with its finding, source and the points it costs before the cap, or unknown. The legal
 * signal with disputes lists each dispute in `disputes`; its `finding` names their kinds, its `source` is the first one's and
 * its `penalty` their sum.
 */
export type RiskSignalLine =
  | { id: RiskSignalId; state: "unknown" }
  | { id: RiskSignalId; state: "known"; finding: string; source: RiskSource; penalty: number; disputes?: RiskDisputeLine[] };

/** Fit, penalty and total of one posting, and what the penalty is made of. */
export interface RiskAssessment {
  /** The fit, 0 to 100. */
  fit: number;
  /** Percent taken off the fit, a whole number from 0 to `RISK_PENALTY_CAP`. */
  penalty: number;
  /** `fit` less the penalty, rounded to a whole number. */
  total: number;
  /** The class whose weights were used. */
  sizeClass: SizeClass;
  /** True when the size is unknown and `DEFAULT_SIZE_CLASS` was assumed. */
  sizeAssumed: boolean;
  /** True when the signals' points added up to more than the cap. */
  capped: boolean;
  /** Every signal in `RISK_SIGNAL_IDS` order. */
  signals: RiskSignalLine[];
  /** How many signals are unknown, out of `signals.length`. */
  unknown: number;
}

/**
 * The risk penalty and the total score, a pure and deterministic function of the fit and the known signals. A signal that is
 * not given is unknown: it adds no penalty but is counted. Each penalising finding costs the points of the weight row of the
 * company's size class (the row for an unknown size while the size signal is unknown); the sum is capped at
 * `RISK_PENALTY_CAP`, and total = fit × (1 − penalty). Each kind of legal dispute costs its own points, so the same dispute
 * costs less at a larger company. Throws `INVALID_OPTION` for a fit outside 0 to 100, a signal given twice (the legal signal
 * may be given once for each kind) or a legal `none` given together with a dispute.
 */
export function assessRisk(fit: number, signals: readonly RiskSignal[], table: readonly RiskWeightRow[] = RISK_WEIGHTS): RiskAssessment {
  if (!Number.isFinite(fit) || fit < 0 || fit > 100) throw new JobRadarError("INVALID_OPTION", "The fit must be a number from 0 to 100");
  const given = new Map<RiskSignalId, RiskSignal>();
  const legal: RiskSignal[] = [];
  for (const signal of signals) {
    if (signal.id === "legal") {
      if (legal.some((other) => other.finding === signal.finding)) throw new JobRadarError("INVALID_OPTION", `The legal finding ${signal.finding} is given twice`);
      legal.push(signal);
      continue;
    }
    if (given.has(signal.id)) throw new JobRadarError("INVALID_OPTION", `The signal ${signal.id} is given twice`);
    given.set(signal.id, signal);
  }
  if (legal.length > 1 && legal.some((signal) => signal.finding === "none")) throw new JobRadarError("INVALID_OPTION", "The legal finding none cannot be given together with a dispute");
  const size = given.get("size");
  const sizeClass = size && (SIZE_CLASSES as readonly string[]).includes(size.finding) ? (size.finding as SizeClass) : DEFAULT_SIZE_CLASS;
  const weights = table.find((row) => row.size === sizeClass)?.weights;
  if (!weights) throw new JobRadarError("INVALID_OPTION", `The weight table has no row for ${sizeClass}`);
  const penaltyOf = (signal: RiskSignal): number => {
    const key = `${signal.id}.${signal.finding}`;
    return (RISK_PENALTY_KEYS as readonly string[]).includes(key) ? weights[key as RiskPenaltyKey] : 0;
  };
  const lines = RISK_SIGNAL_IDS.map((id): RiskSignalLine => {
    if (id === "legal") {
      const [first] = legal;
      if (!first) return { id, state: "unknown" };
      const disputes = legal.flatMap((signal): RiskDisputeLine[] => (signal.finding === "none" ? [] : [{ kind: signal.finding as LegalDisputeKind, source: signal.source, penalty: penaltyOf(signal) }]));
      return {
        id,
        state: "known",
        finding: legal.map((signal) => signal.finding).join(", "),
        source: first.source,
        penalty: disputes.reduce((points, dispute) => points + dispute.penalty, 0),
        ...(disputes.length > 0 ? { disputes } : {}),
      };
    }
    const signal = given.get(id);
    if (!signal) return { id, state: "unknown" };
    return { id, state: "known", finding: signal.finding, source: signal.source, penalty: penaltyOf(signal) };
  });
  const sum = lines.reduce((points, line) => points + (line.state === "known" ? line.penalty : 0), 0);
  const penalty = Math.min(RISK_PENALTY_CAP, sum);
  return {
    fit,
    penalty,
    total: Math.round((fit * (100 - penalty)) / 100),
    sizeClass,
    sizeAssumed: size === undefined,
    capped: sum > RISK_PENALTY_CAP,
    signals: lines,
    unknown: lines.filter((line) => line.state === "unknown").length,
  };
}

/** The growth signal from a company's open-position trend: a finding when the trend is known, nothing (so unknown) when the history is too short. */
export function growthSignal(trend: OpenPositionTrend): RiskSignal | undefined {
  if (trend.kind === "not-enough-data") return undefined;
  const { kind, open, earlier, daysEarlier } = trend;
  return { id: "growth", finding: kind, source: { kind: "open-positions", open, earlier, daysEarlier } };
}
