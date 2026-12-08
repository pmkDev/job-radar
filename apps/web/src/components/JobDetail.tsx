import { useEffect, useRef } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { MarkControls, type MarkActions } from "./MarkControls.js";
import { PostingText } from "./PostingText.js";
import type { TextState } from "./use-full-text.js";

interface JobDetailProps {
  posting: Posting;
  messages: Messages;
  /** The posting's full text, or why there is none. */
  text: TextState;
  /** Without it (the marks cannot be read) the card has no marks. */
  marking?: MarkActions | undefined;
  /** Returns to the list. */
  onBack: () => void;
}

/** The facts of a posting in the order the card lists them; a fact the source left out reads "Not stated". */
function facts({ row }: Posting, messages: Messages): [label: string, value: string][] {
  const stated = (value: string | undefined) => (value === undefined || value === "" ? messages.detail.notStated : value);
  return [
    [messages.columns.locations, stated(row.locations.join(", "))],
    [messages.columns.workModel, messages.workModels[row.workModel]],
    [messages.columns.compensation, stated(row.compensation)],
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

/**
 * A posting's detail page, shown in place of the table: a bar with "Back" on top, the company, the title and the full
 * text on the left, and on the right a card with "Open posting", the marks, the application date and the facts (above
 * the text on narrow screens).
 */
export function JobDetail({ posting, messages, text, marking, onBack }: JobDetailProps) {
  const { row, status } = posting;
  const back = useRef<HTMLButtonElement>(null);
  // The page opens with the focus on "Back": the row that was clicked is gone.
  useEffect(() => back.current?.focus(), []);
  return (
    <div class="detail">
      <div class="detail-bar">
        <button type="button" class="plain" ref={back} onClick={onBack}>
          ← {messages.detail.back}
        </button>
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
          <section aria-label={messages.detail.text}>
            <TextBody text={text} messages={messages} />
          </section>
        </article>
        <aside class="detail-card" aria-label={messages.detail.card}>
          {row.url !== undefined && (
            <a class="open-posting" href={row.url} target="_blank" rel="noopener noreferrer">
              {messages.openPosting}
            </a>
          )}
          {marking && (
            <div class="detail-marks">
              <MarkControls posting={posting} messages={messages} marking={marking} />
            </div>
          )}
          <h3>{messages.detail.facts}</h3>
          <dl class="facts">
            {facts(posting, messages).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}
