import type { SourceLine, SourceLineState } from "../../src/radar.js";

/** An invented status line for a source. */
export function sourceLine(source: string, state: SourceLineState): SourceLine {
  return { source, label: source, state, jobs: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, errors: [] };
}
