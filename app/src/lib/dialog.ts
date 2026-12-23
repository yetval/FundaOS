import { useEffect, type RefObject } from "react";

const STOPS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let outside: HTMLElement | null = null;

/** Keeps Tab inside an open window, and gives the focus back to where it was when the window closes. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    // One window can open from another that is closing, so remember where the focus was before both.
    const now = document.activeElement as HTMLElement | null;
    if (now && now !== document.body && !now.closest("[role=dialog]")) outside = now;
    const before = outside;
    function onKey(e: KeyboardEvent) {
      const box = ref.current;
      if (e.key !== "Tab" || !box) return;
      const stops = [...box.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);
      if (!stops.length) return e.preventDefault();
      const [first, last] = [stops[0], stops[stops.length - 1]];
      const inside = box.contains(document.activeElement);
      if (e.shiftKey ? !inside || document.activeElement === first : !inside || document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      // Only when nothing else took the focus meanwhile, such as the window that opens next.
      window.setTimeout(() => {
        const now = document.activeElement;
        if ((!now || now === document.body) && before?.isConnected) before.focus({ preventScroll: true });
      }, 60);
    };
  }, [open, ref]);
}
