import { useEffect, useState, type RefObject } from "react";

/** Whether a card holds more than it shows, so its edge can say so. Scrollbars only show under the pointer. */
export function useMoreBelow(body: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const areas = [...el.querySelectorAll<HTMLElement>("div, ul")].filter((d) => d.scrollHeight > d.clientHeight + 6 && getComputedStyle(d).overflowY === "auto" && !d.closest(".xterm"));
        setMore(areas.some((d) => d.scrollTop + d.clientHeight < d.scrollHeight - 6));
      });
    };
    const size = new ResizeObserver(look);
    size.observe(el);
    const content = new MutationObserver(look);
    content.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener("scroll", look, true);
    look();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      content.disconnect();
      el.removeEventListener("scroll", look, true);
    };
  }, [body]);
  return more;
}
