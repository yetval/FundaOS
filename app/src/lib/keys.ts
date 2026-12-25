import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { isShortcut } from "./access";

/** True while the person is typing, when single-letter shortcuts have to stay out of the way. */
export function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable], .xterm"));
}

/** Single-key shortcuts for the screen on show. */
export function useKeys(keys: Record<string, () => void>, enabled = true) {
  const ref = useRef(keys);
  ref.current = keys;
  useLayoutEffect(() => {
    if (!enabled) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !isShortcut(e.key) || isTyping(e.target)) return;
      const action = ref.current[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!action) return;
      e.preventDefault();
      // Holding a key keeps moving through a list, but never acts twice, such as clearing the whole inbox.
      if (e.repeat && !/^(Arrow(Up|Down)|[jk])$/i.test(e.key)) return;
      // Show the result before the next key arrives, so a fast typist never acts on an old screen.
      flushSync(action);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
