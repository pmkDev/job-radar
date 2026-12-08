import { useCallback, useEffect, useRef, useState } from "preact/hooks";

/** The screens on which the sidebar is a drawer: narrow windows and phones held sideways (a touch screen no taller than 500px, whatever its width). It is the query of the narrow-screen rules in styles.css (keep them equal), and the drawer closes when it stops matching, so that no width in between leaves a drawer open beside the sidebar. */
const NARROW = "(max-width: 800px), (pointer: coarse) and (max-height: 500px)";

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => !item.hasAttribute("disabled") && item.getAttribute("aria-hidden") !== "true");
}

interface Drawer {
  open: boolean;
  toggle: () => void;
  close: () => void;
  /** Goes on the sidebar: the focus moves to it when the drawer opens. */
  ref: { current: HTMLElement | null };
}

/**
 * The sidebar as a modal drawer on narrow screens. It closes on Esc and when the window becomes wide enough to show the
 * sidebar beside the page. While it is open Tab stays inside it and the rest of the page is inert; focus moves into it
 * when it opens and returns to where it came from when it closes, unless it has moved on by then (to the settings dialog
 * a selection opened). If the opener is gone by then (a selection closed the detail page and its menu button), the focus
 * goes to the menu button that took its place.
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
    const sidebar = ref.current;
    // Everything beside the sidebar (and its backdrop, which closes the drawer on a click) is out of reach while it is open.
    const behind = [...(sidebar?.parentElement?.children ?? [])].filter((item) => item !== sidebar && !item.classList.contains("drawer-backdrop") && !item.hasAttribute("inert"));
    for (const item of behind) item.setAttribute("inert", "");
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") setOpen(false);
      if (event.key !== "Tab" || !sidebar) return;
      const items = focusableIn(sidebar);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && sidebar.contains(active) && active !== sidebar;
      if (event.shiftKey ? !inside || active === first : !inside || active === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    const narrow = typeof matchMedia === "function" ? matchMedia(NARROW) : undefined;
    const onNarrow = (event: MediaQueryListEvent) => !event.matches && setOpen(false);
    document.addEventListener("keydown", onKey);
    narrow?.addEventListener("change", onNarrow);
    return () => {
      document.removeEventListener("keydown", onKey);
      narrow?.removeEventListener("change", onNarrow);
      for (const item of behind) item.removeAttribute("inert");
      const active = document.activeElement;
      const focusLeft = active === null || active === document.body || sidebar?.contains(active);
      if (!focusLeft) return;
      const opener = before.current instanceof HTMLElement && before.current.isConnected ? before.current : document.querySelector<HTMLElement>(`[aria-controls="${sidebar?.id}"]`);
      opener?.focus();
    };
  }, [open]);
  return { open, toggle, close, ref };
}
