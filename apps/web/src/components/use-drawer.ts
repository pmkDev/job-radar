import { useCallback, useEffect, useRef, useState } from "preact/hooks";

/** The widths above which the sidebar is always visible and is not a drawer. */
const WIDE = "(min-width: 801px)";

interface Drawer {
  open: boolean;
  toggle: () => void;
  close: () => void;
  /** Goes on the sidebar: the focus moves to it when the drawer opens. */
  ref: { current: HTMLElement | null };
}

/**
 * The sidebar as a drawer on narrow screens. It closes on Esc and when the window becomes wide enough to show the sidebar
 * beside the page; focus moves into it when it opens and returns to where it came from when it closes, unless it has
 * moved on by then (to the settings dialog a selection opened).
 */
export function useDrawer(): Drawer {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  const before = useRef<Element | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  useEffect(() => {
    if (!open) return;
    before.current = document.activeElement;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setOpen(false);
    };
    const wide = typeof matchMedia === "function" ? matchMedia(WIDE) : undefined;
    const onWide = (event: MediaQueryListEvent) => event.matches && setOpen(false);
    document.addEventListener("keydown", onKey);
    wide?.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      wide?.removeEventListener("change", onWide);
      const active = document.activeElement;
      const focusLeft = active === null || active === document.body || ref.current?.contains(active);
      if (focusLeft && before.current instanceof HTMLElement && before.current.isConnected) before.current.focus();
    };
  }, [open]);
  return { open, toggle, close, ref };
}
