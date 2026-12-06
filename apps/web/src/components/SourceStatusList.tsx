import type { PageOrigin } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { SourceLine } from "../radar.js";

interface SourceStatusListProps {
  sources: readonly SourceLine[];
  messages: Messages;
}

/** The order in which a source's pages are counted: fresh from the source first, fallbacks last. */
const ORIGINS: readonly PageOrigin[] = ["loaded", "unchanged", "cache", "old"];

/** The parts of a source's line after its state, joined with " · ". */
function details(line: SourceLine, messages: Messages): string[] {
  const ran = line.state !== "off" && line.state !== "unavailable" && line.state !== "skipped";
  const pages = ORIGINS.filter((origin) => line.pages[origin] > 0).map((origin) => messages.pageOrigins[origin](line.pages[origin]));
  return [
    ...(line.note === undefined ? [] : [line.note]),
    ...(ran && line.jobs > 0 ? [messages.jobCount(line.jobs)] : []),
    ...(pages.length > 0 ? [pages.join(", ")] : []),
    ...(line.cacheAgeMs === undefined ? [] : [messages.cacheAge(line.cacheAgeMs)]),
  ];
}

/** Per source: its state, how many jobs it returned, where its pages came from and what went wrong. */
export function SourceStatusList({ sources, messages }: SourceStatusListProps) {
  return (
    <ul class="sources" aria-label={messages.sourcesLabel}>
      {sources.map((line) => (
        <li key={line.source} data-source={line.source} data-state={line.state}>
          <strong>{line.label}:</strong> {[messages.sourceStates[line.state], ...details(line, messages)].join(" · ")}
          {line.errors.map((error) => (
            <span class="error" key={`${error.target}:${error.code}`}>
              {` · ${error.target}: ${error.message}`}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}
