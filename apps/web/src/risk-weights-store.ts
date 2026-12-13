import { JobRadarError, parseRiskWeights, RISK_PENALTY_CAP, RISK_WEIGHTS, type RiskPenaltyKey, type RiskWeightRow, type RiskWeights } from "@job-radar/core";
import type { KeyValueStore } from "./view-settings.js";

export const RISK_WEIGHTS_STORAGE_KEY = "job-radar.web.risk-weights";

/** The default weight table as a list the app can hold and compare. */
export const DEFAULT_RISK_WEIGHTS: readonly RiskWeightRow[] = parseRiskWeights(RISK_WEIGHTS);

/** The weight table in force: the user's, or the defaults. `problem` says why a stored table could not be read (the defaults apply then, and the stored text stays untouched until the user saves or resets). */
export interface StoredRiskWeights {
  table: readonly RiskWeightRow[];
  problem?: string;
}

/** The stored weight table. Never throws: without a stored table, or with one that cannot be read, the defaults apply. */
export function loadRiskWeights(storage: KeyValueStore | undefined): StoredRiskWeights {
  let text: string | null;
  try {
    text = storage?.getItem(RISK_WEIGHTS_STORAGE_KEY) ?? null;
  } catch {
    return { table: DEFAULT_RISK_WEIGHTS, problem: "browser storage is blocked" };
  }
  if (text === null) return { table: DEFAULT_RISK_WEIGHTS };
  try {
    return { table: parseRiskWeights(JSON.parse(text)) };
  } catch (error) {
    return { table: DEFAULT_RISK_WEIGHTS, problem: error instanceof SyntaxError ? "the stored text is not valid JSON" : error instanceof Error ? error.message : String(error) };
  }
}

/** Stores the table after checking it again. Throws `INVALID_OPTION` for a table that does not pass the check and `INVALID_CONFIG` without storage or when it is full. */
export function saveRiskWeights(storage: KeyValueStore | undefined, table: readonly RiskWeightRow[]): void {
  const checked = parseRiskWeights(JSON.parse(JSON.stringify(table)));
  try {
    if (!storage) throw new Error("no browser storage");
    storage.setItem(RISK_WEIGHTS_STORAGE_KEY, JSON.stringify(checked));
  } catch (error) {
    throw new JobRadarError("INVALID_CONFIG", "The risk weights cannot be saved: browser storage is not available or full", { cause: error });
  }
}

/** Why typed text is not a weight: empty or not a number, negative, not a whole number, or above the cap of the penalty. */
export type WeightProblem = "not-a-number" | "negative" | "fraction" | "too-large";

/** The weight that `typed` stands for, or the reason it is none. A weight is a whole number of points from 0 to the cap. */
export function weightOf(typed: string): { weight: number } | { problem: WeightProblem } {
  const text = typed.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return { problem: "not-a-number" };
  const number = Number(text);
  if (!Number.isFinite(number)) return { problem: "too-large" };
  if (number < 0) return { problem: "negative" };
  if (!Number.isInteger(number)) return { problem: "fraction" };
  if (number > RISK_PENALTY_CAP) return { problem: "too-large" };
  return { weight: number };
}

/** The table with one weight changed. The `unknown` row follows the class 50 to 250, so editing that class changes both. */
export function withWeight(table: readonly RiskWeightRow[], size: Exclude<RiskWeightRow["size"], "unknown">, key: RiskPenaltyKey, weight: number): RiskWeightRow[] {
  const changed = (weights: RiskWeights): RiskWeights => ({ ...weights, [key]: weight });
  return table.map((row) => (row.size === size || (size === "50-250" && row.size === "unknown") ? { size: row.size, weights: changed(row.weights) } : row));
}

/** Whether a table is the default one. */
export function isDefaultRiskWeights(table: readonly RiskWeightRow[]): boolean {
  return JSON.stringify(table) === JSON.stringify(DEFAULT_RISK_WEIGHTS);
}
