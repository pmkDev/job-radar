import type { SourceLine, SourceLineState } from "../../src/radar.js";

/** An invented status line for a source; it is complete when it is ok, unless `complete` says otherwise. */
export function sourceLine(source: string, state: SourceLineState, complete = state === "ok"): SourceLine {
  return { source, label: source, state, complete, jobs: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, errors: [] };
}
