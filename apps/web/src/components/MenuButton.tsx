import type { Messages } from "../i18n/en.js";
import { Icon } from "./Icon.js";

interface MenuButtonProps {
  messages: Messages;
  /** Whether the sidebar is open as a drawer. */
  open: boolean;
  /** The id of the sidebar, which the button opens and closes. */
  controls: string;
  onToggle: () => void;
}

/** The button that opens the sidebar as a drawer; it is only visible on narrow screens, where the sidebar is hidden. */
export function MenuButton({ messages, open, controls, onToggle }: MenuButtonProps) {
  return (
    <button type="button" class="icon-button menu-button" aria-label={messages.layout.menu} title={messages.layout.menu} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      <Icon name="menu" size={18} />
    </button>
  );
}
