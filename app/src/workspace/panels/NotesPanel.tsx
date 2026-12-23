import { useEffect, useRef, useState } from "react";
import type { PanelProps } from "./types";

export function NotesPanel({ panel, setConfig }: PanelProps) {
  const [text, setText] = useState(typeof panel.config.text === "string" ? panel.config.text : "");
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(text);
  latest.current = text;

  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        window.clearTimeout(timer.current);
        setConfig({ text: latest.current });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <textarea
      value={text}
      maxLength={15000}
      onChange={(e) => {
        setText(e.target.value);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          timer.current = undefined;
          setConfig({ text: latest.current });
        }, 700);
      }}
      aria-label="Notes"
      placeholder="Write anything. It saves as you type."
      className="h-full w-full resize-none bg-transparent px-6 pb-4 text-sm leading-relaxed text-fg outline-none transition-colors duration-150 placeholder:text-subtle focus-visible:bg-[rgb(var(--bg-3)/0.6)]"
    />
  );
}
