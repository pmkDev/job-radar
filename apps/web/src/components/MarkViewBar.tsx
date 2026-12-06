import type { Messages } from "../i18n/en.js";
import { MARK_VIEWS, type MarkView } from "../mark-views.js";

interface MarkViewBarProps {
  selected: MarkView;
  messages: Messages;
  onSelect: (view: MarkView) => void;
}

/** The buttons that switch between the lists of postings: open, interesting, applied, hidden and all. */
export function MarkViewBar({ selected, messages, onSelect }: MarkViewBarProps) {
  return (
    <div class="chips mark-views" role="group" aria-label={messages.marks.views}>
      {MARK_VIEWS.map((view) => (
        <button type="button" class="chip" key={view} aria-pressed={view === selected} onClick={() => onSelect(view)}>
          {messages.marks.viewNames[view]}
        </button>
      ))}
    </div>
  );
}
