import type { DatasetHints as Hints, ProfileVariant, ShortlistEntry, SuggestionReason } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { labelOf } from "../ratings.js";
import { RatingControl, type RatingActions } from "./RatingControl.js";

interface DatasetHintsProps {
  hints: Hints;
  variant: ProfileVariant;
  messages: Messages;
  rating: RatingActions;
  /** The shortlist entries by posting id, for the title of a suggested posting that the app does not hold. */
  entries: ReadonlyMap<string, ShortlistEntry>;
  postings: ReadonlyMap<string, Posting>;
  onOpen: (posting: Posting) => void;
}

function reasonText(reason: SuggestionReason, messages: Messages): string {
  const { reasons } = messages.shortlist.hints;
  switch (reason.kind) {
    case "marked":
      return reasons.marked[reason.mark];
    case "top":
      return reasons.top(reason.rank);
    case "disagreement":
      return reasons.disagreement(reason.lexicalRank, reason.denseRank);
  }
}

/** The coverage figure of the variant and the postings that would add most to its ratings, each with its reasons and the rating buttons. Both follow the ratings at once. */
export function DatasetHints({ hints, variant, messages, rating, entries, postings, onOpen }: DatasetHintsProps) {
  const t = messages.shortlist.hints;
  return (
    <section class="dataset-hints" data-part="hints" aria-labelledby={`hints-${variant.id}`}>
      <h3 id={`hints-${variant.id}`}>{t.heading}</h3>
      <p data-part="coverage" data-rated={hints.coverage.rated} data-of={hints.coverage.of}>
        <strong>{t.coverage(hints.coverage.rated, hints.coverage.of)}</strong>
      </p>
      <p class="setting-hint">{t.coverageHint}</p>
      {hints.suggestions.length === 0 ? (
        <p class="detail-note" data-part="hints-none">
          {t.none}
        </p>
      ) : (
        <ul class="hint-list" aria-label={t.listLabel}>
          {hints.suggestions.map(({ postingId, reasons }) => {
            const posting = postings.get(postingId);
            const title = posting?.row.title ?? entries.get(postingId)?.title ?? postingId;
            const company = posting?.row.company ?? entries.get(postingId)?.company ?? "";
            return (
              <li key={postingId} data-posting={postingId}>
                {posting ? (
                  <button type="button" class="link" data-action="open-posting" onClick={() => onOpen(posting)}>
                    {title}
                  </button>
                ) : (
                  <span>{title}</span>
                )}
                {company !== "" && <span class="company"> {company}</span>}
                <ul class="hint-reasons" aria-label={t.reasonsLabel}>
                  {reasons.map((reason, index) => (
                    <li key={index} data-reason={reason.kind}>
                      {reasonText(reason, messages)}
                    </li>
                  ))}
                </ul>
                {posting && <RatingControl posting={posting} variant={variant} label={labelOf(rating.labels, variant.id, postingId)} messages={messages} actions={rating} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
