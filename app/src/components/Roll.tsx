import { animate, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

/** A number that counts to its new value when it changes. It shows the first value right away. */
export default function Roll({ value, format }: { value: number; format: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const still = useReducedMotion();
  const write = useRef(format);
  write.current = format;

  useEffect(() => {
    const show = (n: number) => {
      shown.current = n;
      if (el.current) el.current.textContent = write.current(n);
    };
    if (still || shown.current === value) {
      show(value);
      return;
    }
    const run = animate(shown.current, value, { duration: 0.45, ease: [0.16, 1, 0.3, 1], onUpdate: show, onComplete: () => show(value) });
    return () => run.stop();
  }, [value, still]);

  // The text is written above, not by React, so a re-render can't cut the count short.
  return <span ref={el} />;
}
