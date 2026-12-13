import { orderShortlistByTotal, shortlistRiskSignals, type OpenPositionStore, type RankedShortlistEntry, type ResearchStore, type RiskSignal, type RiskWeightRow, type ShortlistEntry } from "@job-radar/core";
import { useEffect, useMemo, useState } from "preact/hooks";

/** Where the shortlist reads the employer risk from: the research kept for each company and the history of open positions. Both are only read. */
export interface ShortlistRiskActions {
  research?: ResearchStore | undefined;
  openPositions?: OpenPositionStore | undefined;
  /** The user's weight table; the defaults without one. */
  riskWeights?: readonly RiskWeightRow[] | undefined;
  now?: (() => number) | undefined;
}

/**
 * The entries of a shortlist ordered by total score (fit less the employer risk penalty). It reads the research kept for each
 * company and starts none: a posting without fresh research keeps its fit as total. While the stores are read the list is
 * not shown (`ready` is false), so it never appears in one order and then jumps into another.
 */
export function useShortlistRisk(entries: readonly ShortlistEntry[], actions: ShortlistRiskActions): { ready: boolean; rows: RankedShortlistEntry[] } {
  const { research, openPositions, riskWeights, now } = actions;
  const [read, setRead] = useState<{ entries: readonly ShortlistEntry[]; signals: Map<string, RiskSignal[]> } | undefined>();
  useEffect(() => {
    if (!research || entries.length === 0) return;
    let current = true;
    shortlistRiskSignals(entries, { research, openPositions, ...(now ? { now } : {}) }).then(
      (signals) => current && setRead({ entries, signals }),
      () => current && setRead({ entries, signals: new Map() }),
    );
    return () => {
      current = false;
    };
  }, [entries, research, openPositions, now]);
  const ready = !research || entries.length === 0 || read?.entries === entries;
  const signals = research && read?.entries === entries ? read.signals : undefined;
  const rows = useMemo(() => orderShortlistByTotal(entries, signals ?? new Map(), riskWeights), [entries, signals, riskWeights]);
  return { ready, rows };
}
