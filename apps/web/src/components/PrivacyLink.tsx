import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { Messages } from "../i18n/en.js";

/** Opens the "Data and privacy" page; receives the element that was pressed, so that focus can go back to it. */
export type OpenPrivacy = (trigger: HTMLElement) => void;

const PrivacyContext = createContext<OpenPrivacy | undefined>(undefined);

/** Whoever can show the page provides it: the app (opens the settings) and the settings dialog (switches the section). */
export const PrivacyProvider = PrivacyContext.Provider;

/**
 * The link that goes with a notice about what is sent to an AI provider. It renders nothing where no page can be opened
 * (a component shown on its own, without the app around it).
 */
export function PrivacyLink({ messages }: { messages: Messages }) {
  const open = useContext(PrivacyContext);
  if (!open) return null;
  return (
    <p>
      <button
        type="button"
        class="plain"
        data-action="privacy"
        onClick={(event) => {
          const trigger = event.currentTarget;
          // Not every browser focuses a pressed button; the dialog gives focus back to what had it when it opened.
          trigger.focus();
          open(trigger);
        }}
      >
        {messages.privacyLink}
      </button>
    </p>
  );
}
