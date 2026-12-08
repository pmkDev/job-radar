import { useEffect, useState } from "preact/hooks";

/**
 * The narrow screens: narrow windows and phones held sideways (a touch screen no taller than 500px, whatever its width).
 * On them the sidebar is a drawer, the jobs are cards and the sort order is a select. It is the query of the narrow-screen
 * rules in styles.css (keep them equal).
 */
export const NARROW = "(max-width: 800px), (pointer: coarse) and (max-height: 500px)";

/** Whether the screen is narrow now; follows the window as it changes. Without matchMedia (no browser) it is false. */
export function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === "function" && matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const list = matchMedia(NARROW);
    const onChange = (event: { matches: boolean }) => setNarrow(event.matches);
    setNarrow(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);
  return narrow;
}
