import type { PageOrigin } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { SourceLine } from "../radar.js";
import { explainsRefusal, noticeOf } from "../source-notices.js";

interface SourceStatusListProps {
  sources: readonly SourceLine[];
  messages: Messages;
  /** The ids of the sources the job list is narrowed to. */
  selected: readonly string[];
  /** Adds a source to the selection, or removes it when it is selected. */
  onToggle: (source: string) => void;
}

/** The order in which a source's pages are counted: fresh from the source first, fallbacks last. */
const ORIGINS: readonly PageOrigin[] = ["loaded", "unchanged", "cache", "old"];

/** Whether the source ran, so that its job count means something. */
function ran(line: SourceLine): boolean {
  return line.state !== "off" && line.state !== "unavailable" && line.state !== "skipped";
}

/** Whether the source has jobs to filter by; the others are greyed out and cannot be selected. */
function hasJobs(line: SourceLine): boolean {
  return ran(line) && line.jobs > 0;
}

/** The parts of a source's line after its state, joined with " · ". */
function details(line: SourceLine, messages: Messages): string[] {
  const pages = ORIGINS.filter((origin) => line.pages[origin] > 0).map((origin) => messages.pageOrigins[origin](line.pages[origin]));
  return [
    ...(line.note === undefined ? [] : [line.note]),
    ...(ran(line) && line.jobs > 0 ? [messages.jobCount(line.jobs)] : []),
    ...(pages.length > 0 ? [pages.join(", ")] : []),
    ...(line.cacheAgeMs === undefined ? [] : [messages.cacheAge(line.cacheAgeMs)]),
    ...qualityDetails(line, messages),
  ];
}

/** The shares of a source's jobs without location, date and text; the text share says "not measured" when the source loads text only on demand. */
function qualityDetails({ quality }: SourceLine, { dataQuality }: Messages): string[] {
  if (!quality) return [];
  return [
    dataQuality.location(dataQuality.percent(quality.withoutLocation)),
    dataQuality.date(dataQuality.percent(quality.withoutDate)),
    quality.withoutText === "not-measured" ? dataQuality.textNotMeasured : dataQuality.text(dataQuality.percent(quality.withoutText)),
  ];
}

/** What went wrong with a source, in words; the notice follows a refusal that the notice explains. */
function problems(line: SourceLine, messages: Messages): string[] {
  const notice = noticeOf(line.source);
  return [
    ...line.errors.map((error) => (error.code === "UNAUTHORIZED" ? messages.unauthorized(line.label) : `${error.target}: ${error.message}`)),
    ...(notice && explainsRefusal(notice) && line.errors.some(({ code }) => code === "UNAUTHORIZED") ? [messages.sourceNotices[notice]] : []),
  ];
}

/**
 * Per source, in the sidebar: a dot for its state, its name and how many jobs it returned. Its state in words, where its
 * pages came from and what went wrong are the tooltip, and also text for screen readers. A click selects the source
 * (several at once) and a second click deselects it; a source without jobs is greyed out and does nothing.
 */
export function SourceStatusList({ sources, messages, selected, onToggle }: SourceStatusListProps) {
  return (
    <ul class="sources" aria-label={messages.sourcesLabel}>
      {sources.map((line) => {
        const state = [messages.sourceStates[line.state], ...details(line, messages), ...problems(line, messages)].join(" · ");
        const selectable = hasJobs(line);
        return (
          <li key={line.source} data-source={line.source} data-state={line.state} title={`${line.label}: ${state}`}>
            <button
              type="button"
              class="source-button"
              aria-pressed={selectable ? selected.includes(line.source) : undefined}
              aria-disabled={selectable ? undefined : true}
              onClick={() => selectable && onToggle(line.source)}
            >
              <span class="dot" aria-hidden="true" />
              <span class="source-name">{line.label}</span>
              <span class="count">{selectable ? line.jobs : ""}</span>
              <span class="sr-only">{state}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
