import { orderShortlistByTotal, shortlistRiskSignals, type DemotionPattern, type OpenPositionStore, type RankedShortlistEntry, type ResearchStore, type RiskSignal, type RiskWeightRow, type ShortlistEntry } from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

/** Where the shortlist reads the employer risk from: the research kept for each company and the history of open positions. Both are only read. */
export interface ShortlistRiskActions {
  research?: ResearchStore | undefined;
  openPositions?: OpenPositionStore | undefined;
  /** The user's weight table; the defaults without one. */
  riskWeights?: readonly RiskWeightRow[] | undefined;
  now?: (() => number) | undefined;
  /** The user's demotion patterns; only the switched-on ones matter. They are matched against the texts of the listed postings, loaded with `loadText`. */
  patterns?: readonly DemotionPattern[] | undefined;
  /** Loads the full text of a posting by id; without it no text is loaded and the patterns apply to nothing. A text that fails to load counts as not loaded. */
  loadText?: ((id: string) => Promise<string>) | undefined;
}

/** The texts of the postings that could be loaded, by posting id, for the entries and patterns they were read for. */
interface ReadTexts {
  entries: readonly ShortlistEntry[];
  texts: Map<string, string>;
}

/**
 * The entries of a shortlist ordered by total score (fit less the employer risk penalty). It reads the research kept for each
 * company and starts none: a posting without fresh research keeps its fit as total. While the stores are read the list is
 * not shown (`ready` is false), so it never appears in one order and then jumps into another. With `limit` the research is read
 * for all entries but only the first `limit` (the best by fit) are ordered and returned, so changing the limit needs no new read.
 * Where a switched-on demotion pattern exists, the texts of the listed postings are loaded (those that fail count as not loaded) and the
 * patterns demote the postings they match; the list is then not shown until the texts are read either.
 */
export function useShortlistRisk(entries: readonly ShortlistEntry[], actions: ShortlistRiskActions, limit?: number): { ready: boolean; rows: RankedShortlistEntry[] } {
  const { research, openPositions, riskWeights, now, patterns, loadText } = actions;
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
  const listed = useMemo(() => (limit === undefined ? entries : entries.slice(0, limit)), [entries, limit]);
  const anyActive = patterns?.some((pattern) => pattern.enabled) === true;
  const [readTexts, setReadTexts] = useState<ReadTexts | undefined>();
  // The loader is read when the effect runs; a new identity of it alone does not read every text again.
  const loader = useRef(loadText);
  loader.current = loadText;
  const canLoad = loadText !== undefined;
  useEffect(() => {
    const load = loader.current;
    if (!anyActive || !load || listed.length === 0) return;
    let current = true;
    const texts = new Map<string, string>();
    Promise.all(
      listed.map(async ({ postingId }) => {
        try {
          texts.set(postingId, await load(postingId));
        } catch {
          // A text that cannot be loaded leaves its posting without a pattern penalty.
        }
      }),
    ).then(() => current && setReadTexts({ entries: listed, texts }));
    return () => {
      current = false;
    };
  }, [listed, anyActive, canLoad]);
  const textsRead = !anyActive || !canLoad || listed.length === 0 || readTexts?.entries === listed;
  const texts = anyActive && canLoad && readTexts?.entries === listed ? readTexts.texts : undefined;
  const rows = useMemo(
    () => orderShortlistByTotal(listed, signals ?? new Map(), riskWeights, patterns ? { list: patterns, texts: texts ?? new Map() } : undefined),
    [listed, signals, riskWeights, patterns, texts],
  );
  return { ready: ready && textsRead, rows };
}
