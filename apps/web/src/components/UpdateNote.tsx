import type { Messages } from "../i18n/en.js";

interface UpdateNoteProps {
  messages: Messages;
  onReload: () => void;
}

/** Tells the user that a new version of the installed app is ready; reloading is the user's choice. */
export function UpdateNote({ messages, onReload }: UpdateNoteProps) {
  const text = messages.layout.update;
  return (
    <p class="notice setup-banner" role="status">
      <span>{text.text}</span>
      <button type="button" onClick={onReload}>
        {text.action}
      </button>
    </p>
  );
}
