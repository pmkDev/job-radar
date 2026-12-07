import type { SourcePlugin } from "./plugin.js";

/** What a run searches for: the terms of the role presets and, when the user chose roles or terms, the terms of that choice. */
export interface SearchSelection {
  searchTerms: readonly string[];
  /** The search terms of what the user chose; undefined when the user chose nothing. */
  chosenSearchTerms?: readonly string[] | undefined;
}

/** Sources that search only with what the user chose (a rule of the apps, not of the plugin), and the one broad term they use without a choice. */
const BROAD_SEARCH_TERMS: ReadonlyMap<string, string> = new Map([
  ["ba", "Software"],
  // Adzuna's free tier limits the requests, so it searches with the chosen roles only, as the Bundesagentur does.
  ["adzuna", "Software"],
]);

/** Whether a source searches only with what the user chose, or with one broad term when the user chose nothing. */
export function isChoiceOnlySource(pluginId: string): boolean {
  return BROAD_SEARCH_TERMS.has(pluginId);
}

/**
 * The terms a source searches with: the override, else (for a choice-only source) the chosen or the
 * broad terms, else the selection's. Boards take none.
 */
export function searchTermsFor(plugin: SourcePlugin, override: readonly string[], { searchTerms, chosenSearchTerms }: SearchSelection): readonly string[] {
  if (override.length > 0) return override;
  if (plugin.kind !== "aggregator") return [];
  const broad = BROAD_SEARCH_TERMS.get(plugin.id);
  if (broad === undefined) return searchTerms;
  return chosenSearchTerms ?? [broad];
}
