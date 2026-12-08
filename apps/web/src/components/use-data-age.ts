import { useEffect, useState } from "preact/hooks";

/** How often the age on screen is brought up to date, in milliseconds. */
const TICK_MS = 30_000;

/** How old data from `from` (a time in milliseconds; undefined for none yet) is now, kept current while the page is open. */
export function useDataAge(from: number | undefined, now: () => number): number | undefined {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return from === undefined ? undefined : Math.max(0, now() - from);
}
