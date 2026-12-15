import { parseCompensation, postingHours, postingLanguage, postingSeniority, type PostingHours } from "@job-radar/core";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { Icon } from "./Icon.js";
import { PostingText } from "./PostingText.js";
import type { TextState } from "./use-full-text.js";
import type { OpenPositionsState } from "./use-open-positions.js";

interface JobDetailProps {
  posting: Posting;
  messages: Messages;
  /** The posting's full text, or why there is none. */
  text: TextState;
  /** What the history says about the company's open positions; without it (no history, or a posting without a company) the card has no such section. */
  openPositions?: OpenPositionsState | undefined;
  /** The posting's controls (its marks, later its rating); without it the card has none. */
  actions?: ((posting: Posting) => ComponentChildren) | undefined;
  /** The fit explanation, shown between the title and the text; without it the page has none. */
  explanation?: ComponentChildren;
  /** The name of the list the posting was opened from, for the breadcrumb. */
  listName: string;
  stepper: StepperProps;
  /** The button that opens the sidebar on narrow screens. */
  menu?: ComponentChildren;
  /** Returns to the list. */
  onBack: () => void;
  /** Shows the list filtered to the company. */
  onCompany: (company: string) => void;
}

interface StepperProps {
  /** The posting's place in the list, counted from 1; undefined when a mark took it out of the list. */
  position: number | undefined;
  /** How many jobs the list holds. */
  total: number;
  /** Moves to the previous (-1) or the next (1) job of the list. */
  onStep: (direction: -1 | 1) => void;
}

/** The working time in words: the kind, the percentage and the weekly hours the text states; "Unknown" when it states none. */
function hoursText(hours: PostingHours, messages: Messages): string {
  const { derived, unknown } = messages.detail;
  const parts = [
    hours.kind === "unknown" ? undefined : derived.hourKinds[hours.kind],
    hours.percent && derived.percent(hours.percent.min, hours.percent.max),
    hours.weeklyHours && derived.weeklyHours(hours.weeklyHours.min, hours.weeklyHours.max),
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? unknown : parts.join(", ");
}

/**
 * Language, seniority and hours, derived from the posting's title and text and not stated by the source. The text-based
 * ones wait for the text; the hours also read the source's employment type when the text states none.
 */
function derivedFacts({ row }: Posting, text: TextState, messages: Messages): [label: string, value: string][] {
  const { derived, unknown } = messages.detail;
  const language = text.name === "ready" ? postingLanguage(text.text) : "unknown";
  const seniority = postingSeniority(row.title);
  const fromText: PostingHours = text.name === "ready" ? postingHours(text.text) : { kind: "unknown" };
  // The source's own employment type beats words in a long text; the text adds the hours.
  const fromType = row.employmentType === undefined ? undefined : postingHours(row.employmentType);
  const hours: PostingHours = fromType === undefined || fromType.kind === "unknown" ? fromText : { kind: fromType.kind, ...(fromText.weeklyHours && { weeklyHours: fromText.weeklyHours }) };
  const pending = text.name === "loading" ? "…" : unknown;
  return [
    [derived.language, language === "unknown" ? pending : derived.languages[language]],
    [derived.seniority, seniority === "unknown" ? unknown : derived.seniorities[seniority]],
    [derived.hours, hours.kind === "unknown" && hours.weeklyHours === undefined ? pending : hoursText(hours, messages)],
  ];
}

/** The salary range read from the source's salary text, as the fact after the "Salary" fact that shows the text unchanged; none when the source gave no text. */
function readCompensation(compensation: string | undefined, messages: Messages): [label: string, value: string][] {
  if (compensation === undefined || compensation === "") return [];
  const parsed = parseCompensation(compensation);
  return [[messages.detail.derived.compensation, parsed.kind === "known" ? messages.detail.derived.compensationText(parsed) : messages.detail.unknown]];
}

/** The facts of a posting in the order the card lists them; a fact the source left out reads "Not stated". */
function facts({ row }: Posting, messages: Messages): [label: string, value: string][] {
  const stated = (value: string | undefined) => (value === undefined || value === "" ? messages.detail.notStated : value);
  return [
    [messages.columns.locations, stated(row.locations.join(", "))],
    [messages.columns.workModel, messages.workModels[row.workModel]],
    [messages.columns.compensation, stated(row.compensation)],
    ...readCompensation(row.compensation, messages),
    [messages.columns.posted, row.postedOn === undefined ? messages.detail.notStated : messages.day(row.postedOn)],
    [messages.filters.department, stated(row.department)],
    [messages.filters.employmentType, stated(row.employmentType)],
    [messages.columns.source, row.source],
  ];
}

/** What the text area shows: the text, a placeholder while it loads, or why there is none. */
function TextBody({ text, messages }: { text: TextState; messages: Messages }) {
  switch (text.name) {
    case "ready":
      return <PostingText text={text.text} />;
    case "loading":
      return (
        <p class="detail-note" role="status">
          {messages.detail.loading}
        </p>
      );
    case "failed":
      return (
        <p class="problem" role="alert">
          {messages.detail.failed(text.message)}
        </p>
      );
    case "unavailable":
      return <p class="detail-note">{messages.detail.unavailable}</p>;
  }
}

/** The trend of the company's open positions, as a plain statement; says so while the history is too short. */
function OpenPositions({ state, messages }: { state: OpenPositionsState; messages: Messages }) {
  const texts = messages.detail.openPositions;
  return (
    <section class="detail-open-positions" aria-label={texts.heading}>
      <h3>{texts.heading}</h3>
      {state.name === "failed" ? (
        <p class="problem" role="alert">
          {texts.failed(state.message)}
        </p>
      ) : (
        <p class="detail-note" role="status">
          {state.name === "loading" ? texts.loading : state.trend.kind === "not-enough-data" ? texts.notEnough : texts.trend(state.trend)}
        </p>
      )}
    </section>
  );
}

/**
 * A posting's detail page, shown in place of the table: a sticky bar with "Back", the breadcrumb and the stepper on top, the company, the title and the full
 * text on the left, and on the right a card with "Open posting", the marks, the application date and the facts (above
 * the text on narrow screens).
 */
export function JobDetail({ posting, messages, text, openPositions, actions, explanation, listName, stepper, menu, onBack, onCompany }: JobDetailProps) {
  const { row, status } = posting;
  const back = useRef<HTMLButtonElement>(null);
  const derived = useMemo(() => derivedFacts(posting, text, messages), [row.title, row.employmentType, text, messages]);
  // The page opens with the focus on "Back": the row that was clicked is gone.
  useEffect(() => back.current?.focus(), []);
  return (
    <div class="detail">
      <div class="detail-bar">
        {menu}
        <button type="button" class="plain" ref={back} onClick={onBack}>
          ← {messages.detail.back}
        </button>
        <nav class="breadcrumb" aria-label={messages.detail.breadcrumb}>
          <ol>
            <li>
              <button type="button" class="plain" onClick={onBack}>
                {messages.detail.jobs}
              </button>
            </li>
            <li>
              <button type="button" class="plain" onClick={onBack}>
                {listName}
              </button>
            </li>
            <li>
              <button type="button" class="plain" title={messages.detail.companyJobs(row.company)} onClick={() => onCompany(row.company)}>
                {row.company}
              </button>
            </li>
            <li class="current" aria-current="page">
              {row.title}
            </li>
          </ol>
        </nav>
        <div class="stepper" role="group" aria-label={messages.detail.stepper}>
          <button type="button" class="icon-button" aria-label={messages.detail.previous} title={`${messages.detail.previous} (k)`} disabled={stepper.position === undefined || stepper.position <= 1} onClick={() => stepper.onStep(-1)}>
            <Icon name="up" size={16} />
          </button>
          {stepper.position !== undefined && <span class="position">{messages.detail.position(stepper.position, stepper.total)}</span>}
          <button type="button" class="icon-button" aria-label={messages.detail.next} title={`${messages.detail.next} (j)`} disabled={stepper.position === undefined || stepper.position >= stepper.total} onClick={() => stepper.onStep(1)}>
            <Icon name="down" size={16} />
          </button>
        </div>
      </div>
      <div class="detail-page">
        <article class="detail-main" aria-label={messages.detail.page(row.title, row.company)}>
          <p class="detail-company">{row.company}</p>
          <h2 class="detail-title">{row.title}</h2>
          {status === "gone" && (
            <p class="detail-gone" role="status">
              {messages.detail.gone}
            </p>
          )}
          {explanation}
          <section class="posting-section" aria-label={messages.detail.text}>
            <h3 class="posting-section-heading">{messages.detail.postingHeading}</h3>
            <TextBody text={text} messages={messages} />
          </section>
        </article>
        <aside class="detail-card" aria-label={messages.detail.card}>
          {row.url !== undefined && (
            <a class="open-posting" href={row.url} target="_blank" rel="noopener noreferrer">
              {messages.openPosting}
            </a>
          )}
          {actions && (
            <div class="detail-marks">
              {actions(posting)}
            </div>
          )}
          <h3>{messages.detail.facts}</h3>
          <dl class="facts">
            {[...facts(posting, messages), ...derived].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {openPositions && <OpenPositions state={openPositions} messages={messages} />}
        </aside>
      </div>
    </div>
  );
}
