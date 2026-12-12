import { RATINGS, type Label, type Rating } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { Icon } from "./Icon.js";

/** What rating does; a view without it has no rating controls. */
export interface RatingActions {
  /** The role variants a posting can be rated for. */
  variants: readonly { id: string; label: string }[];
  /** Every stored label. */
  labels: readonly Label[];
  /** Whether a first rating can be saved here: it freezes the full text, which a view without a way to load texts (the snapshot file) lacks. */
  canStart: boolean;
  /** Rates the posting for the variant, loading its full text first when the rating is the first one. */
  onRate: (posting: Posting, variantId: string, rating: Rating) => void;
  /** Removes the rating of the posting for the variant. */
  onRemove: (posting: Posting, variantId: string) => void;
}

interface RatingControlProps {
  posting: Posting;
  variant: { id: string; label: string };
  label: Label | undefined;
  messages: Messages;
  actions: Pick<RatingActions, "onRate" | "onRemove" | "canStart">;
  /** Names the variant next to the buttons (the detail view, where there is one control per variant). */
  showVariant?: boolean;
}

/** Four buttons 0 to 3 for one posting and one variant, and a button that removes the rating. Named after the posting and the variant. */
export function RatingControl({ posting, variant, label, messages, actions, showVariant = false }: RatingControlProps) {
  const { row } = posting;
  const { ratings } = messages;
  // Changing a rating needs no text; only a first rating does.
  const blocked = label === undefined && !actions.canStart;
  return (
    <div class="rating" role="group" aria-label={ratings.group(variant.label, row)} data-variant={variant.id}>
      {showVariant && <span class="rating-variant">{variant.label}</span>}
      <span class="rating-buttons">
        {RATINGS.map((rating) => (
          <button
            type="button"
            class="rate"
            data-rating={rating}
            key={rating}
            aria-pressed={label?.rating === rating}
            aria-label={ratings.rate(rating, variant.label, row)}
            title={blocked ? ratings.noTextTitle : ratings.scale[rating]}
            disabled={blocked}
            onClick={() => label?.rating !== rating && actions.onRate(posting, variant.id, rating)}
          >
            {rating}
          </button>
        ))}
        {label !== undefined && (
          <button type="button" class="rate-remove" aria-label={ratings.remove(variant.label, row)} title={ratings.removeTitle} onClick={() => actions.onRemove(posting, variant.id)}>
            <Icon name="close" size={14} />
          </button>
        )}
      </span>
    </div>
  );
}
