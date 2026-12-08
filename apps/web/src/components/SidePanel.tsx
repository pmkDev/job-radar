import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { Icon } from "./Icon.js";

interface SidePanelProps {
  messages: Messages;
  /** The accessible name of the panel. */
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}

/**
 * A panel at the side of the page for what does not belong above the table: the company list and the settings.
 * Focus moves into it when it opens and back to where it came from when it closes; Esc and the close button close it.
 */
export function SidePanel({ messages, title, onClose, children }: SidePanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <div class="side-panel" role="dialog" aria-label={title} tabIndex={-1} ref={panel}>
      <button type="button" class="icon-button side-panel-close" aria-label={messages.layout.close} title={messages.layout.close} onClick={onClose}>
        <Icon name="close" size={16} />
      </button>
      <div class="side-panel-body">{children}</div>
    </div>
  );
}
