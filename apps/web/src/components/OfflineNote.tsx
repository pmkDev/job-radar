import type { Messages } from "../i18n/en.js";

/** Tells the user that the app has no connection, so that the list may be older than it looks and cannot be refreshed. */
export function OfflineNote({ messages }: { messages: Messages }) {
  return (
    <p class="notice setup-banner" role="status">
      <span>{messages.layout.offline}</span>
    </p>
  );
}
