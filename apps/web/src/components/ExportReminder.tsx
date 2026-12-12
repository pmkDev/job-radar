import type { Messages } from "../i18n/en.js";

interface ExportReminderProps {
  messages: Messages;
  /** Whole days since the last export; undefined when there never was one. */
  days: number | undefined;
  onExport: () => void;
}

/** Reminds the user to export the local data, which only this browser holds. */
export function ExportReminder({ messages, days, onExport }: ExportReminderProps) {
  const text = messages.setup.backup.reminder;
  return (
    <p class="notice setup-banner" role="status">
      <span>{days === undefined ? text.never : text.old(days)}</span>
      <button type="button" onClick={onExport}>
        {text.action}
      </button>
    </p>
  );
}
