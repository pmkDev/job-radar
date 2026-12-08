import { useEffect, useMemo, useState } from "preact/hooks";
import type { TextLoader } from "../full-text.js";

/** What the detail page shows of a posting's text. `unavailable`: the app has no way to load it (the snapshot view). */
export type TextState = { name: "loading" } | { name: "ready"; text: string } | { name: "failed"; message: string } | { name: "unavailable" };

function startedBy(load: TextLoader, id: string): Promise<string> {
  try {
    return load(id);
  } catch (error) {
    return Promise.reject(error);
  }
}

/**
 * The full text of the posting `id` (none: nothing to load), loaded when the id is first asked for and kept in memory
 * while `load` stays the same, so that a text opened once does not load again. A failed load is not kept: opening the
 * posting again tries again.
 */
export function useFullText(load: TextLoader | undefined, id: string | undefined): TextState {
  const texts = useMemo(() => new Map<string, Promise<string>>(), [load]);
  const [state, setState] = useState<{ id: string | undefined; text: TextState }>({ id: undefined, text: { name: "loading" } });
  useEffect(() => {
    if (id === undefined) {
      // Closing the page forgets what it showed, so that opening it again does not start with an old failure.
      setState({ id: undefined, text: { name: "loading" } });
      return;
    }
    if (load === undefined) return;
    let current = true;
    let promise = texts.get(id);
    if (!promise) {
      // A loader that throws instead of rejecting is a failure like any other.
      const loading = (promise = startedBy(load, id));
      texts.set(id, loading);
      loading.catch(() => texts.delete(id));
    }
    promise.then(
      (text) => current && setState({ id, text: { name: "ready", text } }),
      (error: unknown) => current && setState({ id, text: { name: "failed", message: error instanceof Error ? error.message : String(error) } }),
    );
    return () => {
      current = false;
    };
  }, [load, texts, id]);
  if (load === undefined) return { name: "unavailable" };
  // The state of another posting, or none yet, shows as loading, so that a text never appears under a different title.
  return state.id === id ? state.text : { name: "loading" };
}
