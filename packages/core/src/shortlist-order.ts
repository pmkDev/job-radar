import { companyIdentity, namesCompany } from "./company-identity.js";
import { today } from "./day.js";
import type { DemotionPattern } from "./demotion-patterns.js";
import { assessRisk, growthSignal, RISK_WEIGHTS, type RiskSignal, type RiskWeightRow } from "./employer-risk.js";
import { researchRiskSignals } from "./employer-research.js";
import { assessPatterns, combinedTotal, type PatternMatchLine } from "./pattern-penalty.js";
import { openPositionTrend, type OpenPositionStore } from "./open-positions.js";
import { cachedResearch, type ResearchStore } from "./research-cache.js";
import type { ShortlistEntry } from "./shortlist.js";

/**
 * The identity under which the employer research of a listed posting's company is kept (the `companyIdentity` that every
 * posting of the company shares), or undefined when the posting names no company: nothing can be researched for it.
 */
export function shortlistCompanyKey(entry: Pick<ShortlistEntry, "postingId" | "company">): string | undefined {
  if (!namesCompany(entry.company)) return undefined;
  return companyIdentity({ id: entry.postingId, source: "", company: entry.company });
}

/** One row of the shortlist as it is ordered: the entry with its fit, the risk penalty and the total. */
export interface RankedShortlistEntry {
  entry: ShortlistEntry;
  /** The entry's score, 0 to 100. */
  fit: number;
  /** Percent of the fit the employer risk takes off, a whole number from 0 up to the cap (30); 0 without research. */
  penalty: number;
  /** The fit less the risk penalty and the pattern penalty, combined multiplicatively; the fit itself for a posting with neither. */
  total: number;
  /** Percent of the fit the demotion patterns take off, a whole number from 0 up to the cap (30); 0 without active patterns or without the posting's text. */
  patternPenalty: number;
  /** The active patterns that matched, with the matching text. */
  patternMatches: PatternMatchLine[];
  /** Whether the posting's text was available to the patterns. False for a posting without a loaded text: no pattern was applied to it. */
  textLoaded: boolean;
  /** False when no fresh research of the posting's company is known: the total is then the fit. */
  researched: boolean;
}

/** The demotion patterns and the loaded texts of the listed postings (by posting id) that they are matched against. */
export interface ShortlistPatterns {
  list: readonly DemotionPattern[];
  texts: ReadonlyMap<string, string>;
}

/**
 * The shortlist ordered by total score, best first: fit × (1 − risk penalty) × (1 − pattern penalty). `signals` holds the known risk signals of every
 * researched company by `shortlistCompanyKey`; a posting whose company is not in it is not researched and keeps its fit as
 * total, so those are ordered by fit alone. The penalty is capped (30 % of the fit), so every posting stays on the list, only
 * lower. Equal totals keep the higher fit first, then the order of `entries`. A pure function: it starts no research and
 * does not change `entries`.
 * With `patterns`, the active patterns are matched against the text of each posting that is in `texts`; a posting without a
 * loaded text, or no active pattern, leaves the total as it was. The pattern penalty is capped as well (30 %), so a matching
 * posting is demoted and never removed.
 */
export function orderShortlistByTotal(
  entries: readonly ShortlistEntry[],
  signals: ReadonlyMap<string, readonly RiskSignal[]>,
  weights: readonly RiskWeightRow[] = RISK_WEIGHTS,
  patterns?: ShortlistPatterns,
): RankedShortlistEntry[] {
  return entries
    .map((entry, position) => {
      const key = shortlistCompanyKey(entry);
      const known = key === undefined ? undefined : signals.get(key);
      const { fit, penalty } = assessRisk(entry.score, known ?? [], weights);
      const assessed = assessPatterns(patterns?.texts.get(entry.postingId), patterns?.list ?? []);
      const total = combinedTotal(fit, penalty, assessed.penalty);
      return { row: { entry, fit, penalty, total, patternPenalty: assessed.penalty, patternMatches: assessed.matches, textLoaded: assessed.textLoaded, researched: known !== undefined }, position };
    })
    .sort((a, z) => z.row.total - a.row.total || z.row.fit - a.row.fit || a.position - z.position)
    .map(({ row }) => row);
}

export interface ShortlistRiskOptions {
  /** Where finished employer research is kept. It is only read: nothing here asks a provider. */
  research: ResearchStore;
  /** The history of open positions, for the growth signal of a researched company; without it that signal is unknown. */
  openPositions?: OpenPositionStore | undefined;
  /** The clock in milliseconds, for the age of a result and the day of the trend; `Date.now` by default. */
  now?: () => number;
}

/**
 * The known risk signals of every company of `entries` that has fresh research (at most 30 days old, made with the current
 * prompt version) in the store, by `shortlistCompanyKey`: the researched signals and, for a researched company, the growth
 * signal of its open positions. A company without research, with a stale result or without a name is left out and counts as
 * not researched. This only reads the stores and never starts a research; a store that cannot be read counts as holding
 * nothing, so the list is shown by fit.
 */
export async function shortlistRiskSignals(entries: readonly ShortlistEntry[], options: ShortlistRiskOptions): Promise<Map<string, RiskSignal[]>> {
  const { research, openPositions, now = Date.now } = options;
  const keys = new Set<string>();
  for (const entry of entries) {
    const key = shortlistCompanyKey(entry);
    if (key !== undefined) keys.add(key);
  }
  const signals = new Map<string, RiskSignal[]>();
  await Promise.all(
    [...keys].map(async (key) => {
      const cached = await cachedResearch(research, key, now());
      if (cached === undefined || cached.freshness !== "fresh") return;
      const { signals: researched, disputes } = cached.assessment;
      const known = researchRiskSignals(researched, disputes);
      if (openPositions) {
        try {
          const growth = growthSignal(openPositionTrend(await openPositions.entries(key), today(now())));
          if (growth) known.unshift(growth);
        } catch {
          // A history that cannot be read leaves the growth signal unknown.
        }
      }
      signals.set(key, known);
    }),
  );
  return signals;
}
