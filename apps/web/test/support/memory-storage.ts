import type { KeyValueStore } from "../../src/view-settings.js";

/** A storage that keeps its values in a map, like the browser's. */
export function memoryStorage(initial: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}
