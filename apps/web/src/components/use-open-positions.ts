import { openPositionTrend, type OpenPositionStore, type OpenPositionTrend } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";

/** What the detail page shows of a company's open positions: it is read, there is a trend (also "not enough data"), or the history cannot be read. */
export type OpenPositionsState = { name: "loading" } | { name: "ready"; trend: OpenPositionTrend } | { name: "failed"; message: string };

/**
 * The trend of the open positions of `company` (an `openPositionsKey`; none: nothing to show) on `today`, read from `store`
 * (none: nothing to show). `recorded` counts the recordings of a run: the history is read again after each one.
 */
export function useOpenPositions(store: OpenPositionStore | undefined, company: string | undefined, today: string, recorded: number): OpenPositionsState | undefined {
  const [state, setState] = useState<{ key: string; state: OpenPositionsState } | undefined>();
  const key = `${company ?? ""}|${today}|${recorded}`;
  useEffect(() => {
    if (!store || company === undefined) return;
    let current = true;
    store.entries(company).then(
      (entries) => current && setState({ key, state: { name: "ready", trend: openPositionTrend(entries, today) } }),
      (error: unknown) => current && setState({ key, state: { name: "failed", message: error instanceof Error ? error.message : String(error) } }),
    );
    return () => {
      current = false;
    };
  }, [store, company, today, recorded]);
  if (!store || company === undefined) return undefined;
  // The state of another company or an earlier recording shows as loading, so that a trend never appears under another company.
  return state?.key === key ? state.state : { name: "loading" };
}
