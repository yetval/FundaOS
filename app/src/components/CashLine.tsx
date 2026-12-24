import { useLayoutEffect, useRef, useState } from "react";
import { dateAfter, type Forecast } from "../lib/runway";

const PAD = { top: 6, right: 6, bottom: 22, left: 1 };
const NO_END = 24; // months shown when the cash doesn't run out

/** Cash from today to the day it runs out, small enough for a card. `tried` is the same with the hires being tried out. */
export default function CashLine({ base, tried, today, low }: { base: Forecast; tried: Forecast | null; today: Date; low: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const { w, h } = size;
  const lines = tried ? [base, tried] : [base];
  // Today's path sets the scale, so a hire visibly pulls the end closer.
  const span = Math.max(1, base.months ?? NO_END);
  const top = Math.max(1, ...lines.flatMap((f) => f.line.filter((p) => p.at <= span).map((p) => p.cash)));
  const bottom = h - PAD.bottom;
  const x = (at: number) => PAD.left + (Math.min(at, span) / span) * (w - PAD.left - PAD.right);
  const y = (cash: number) => bottom - (Math.max(0, cash) / top) * (bottom - PAD.top);
  const path = (f: Forecast) => f.line.filter((p) => p.at <= span).map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.cash).toFixed(1)}`).join("");
  const main = tried ?? base;
  const color = low ? "rgb(var(--bad))" : "rgb(var(--fg))";
  const end = main.months !== null && main.months <= span ? main.months : null;
  const endLabel = dateAfter(end ?? span, today).toLocaleDateString(undefined, { month: "short", year: "numeric" });

  return (
    <div ref={box} aria-hidden className="min-h-20 flex-1">
      {w > 0 && h > PAD.bottom && (
        <svg width={w} height={h} className="block">
          <line x1={PAD.left} x2={w - PAD.right} y1={bottom} y2={bottom} stroke="rgb(var(--bg-4))" />
          {tried && <path d={path(base)} fill="none" stroke="rgb(var(--fg-3))" strokeWidth={1.5} strokeDasharray="2 5" strokeLinecap="round" />}
          <path d={path(main)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {end !== null && <circle cx={x(end)} cy={bottom} r={4} fill={color} stroke="rgb(var(--bg-2))" strokeWidth={2} />}
          <text x={PAD.left} y={h - 4} className="fill-subtle text-2xs">
            Today
          </text>
          <text x={Math.max(96, x(end ?? span))} y={h - 4} textAnchor="end" className="tabular fill-subtle text-2xs">
            {endLabel}
          </text>
        </svg>
      )}
    </div>
  );
}
