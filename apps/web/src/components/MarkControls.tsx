import { isDay } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import type { MarkKind } from "../marks.js";
import { Icon, type IconName } from "./Icon.js";

/** What the marks do; a view without them only lists the postings. */
export interface MarkActions {
  /** Marks the posting, or removes the mark when it already has this one. */
  onToggle: (posting: Posting, kind: MarkKind) => void;
  /** Sets the application date of an applied posting. */
  onAppliedOn: (id: string, date: string) => void;
}

const MARK_KINDS: readonly MarkKind[] = ["interesting", "applied", "hidden"];

const MARK_ICONS: Record<MarkKind, IconName> = { interesting: "star", applied: "check", hidden: "hide" };

interface MarkControlsProps {
  posting: Posting;
  messages: Messages;
  marking: MarkActions;
}

/** The three marks as icon buttons, named after the posting, and the application date of an applied posting. */
export function MarkControls({ posting, messages, marking }: MarkControlsProps) {
  const { row, mark } = posting;
  return (
    <>
      <span class="mark-buttons">
        {MARK_KINDS.map((kind) => (
          <button
            type="button"
            class="mark"
            data-kind={kind}
            key={kind}
            aria-pressed={mark?.kind === kind}
            aria-label={messages.marks.actionOn(kind, row)}
            title={messages.marks.actions[kind]}
            onClick={() => marking.onToggle(posting, kind)}
          >
            <Icon name={MARK_ICONS[kind]} size={16} />
          </button>
        ))}
      </span>
      {mark?.kind === "applied" && mark.appliedOn !== undefined && (
        <label class="applied-on">
          {messages.marks.appliedOn}
          <input
            type="date"
            value={mark.appliedOn}
            onChange={(event) => {
              const { value } = event.currentTarget;
              // A cleared field or a typed year with too many digits is no day: the stored date comes back.
              if (isDay(value)) marking.onAppliedOn(row.id, value);
              else event.currentTarget.value = mark.appliedOn ?? "";
            }}
          />
        </label>
      )}
    </>
  );
}
