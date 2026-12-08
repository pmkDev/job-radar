import { useEffect, useRef } from "preact/hooks";

interface DetailKeys {
  /** Whether the detail page is open and takes the keys. */
  active: boolean;
  /** Esc: back to the list. */
  onClose: () => void;
  /** k and j: the previous and the next job of the list. */
  onStep: (direction: -1 | 1) => void;
}

/** Where typing goes: j and k are letters there, not commands. */
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null);
}

/** Esc closes the open detail page and j / k step to the next and the previous job, except while typing or with a modifier key held. */
export function useDetailKeys({ active, onClose, onStep }: DetailKeys): void {
  const latest = useRef({ onClose, onStep });
  latest.current = { onClose, onStep };
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") latest.current.onClose();
      else if ((event.key === "j" || event.key === "k") && !isTyping(event.target)) latest.current.onStep(event.key === "j" ? 1 : -1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}
