import { useLayoutEffect, type RefObject } from "react";

/** Makes a box as tall as its text where the webview can't do that by itself (field-sizing, which Safari got in version 26). */
export function useGrow(ref: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || CSS.supports("field-sizing", "content")) return;
    const fit = () => {
      const scroller = el.closest("main");
      const top = scroller?.scrollTop ?? 0;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      // Measuring makes the page short for a moment, which can move it.
      if (scroller) scroller.scrollTop = top;
    };
    fit();
    // Another width breaks the lines elsewhere.
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, text]);
}
