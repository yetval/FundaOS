import { useLayoutEffect, useRef, useState } from "react";

/**
 * How wide the board can be, known before the first card is drawn. It is 0 until then.
 * Cards glide when they are arranged. When the window changes they go straight to their new places, so `data-still` holds the glide off.
 */
export function useBoardWidth() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let last = 0;
    let frame = 0;
    const settle = (left: number) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => (left ? settle(left - 1) : delete el.dataset.still));
    };
    const measure = () => {
      const now = el.offsetWidth;
      if (!now || now === last) return;
      last = now;
      el.dataset.still = "";
      setWidth(now);
      settle(2);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return { width, containerRef };
}
