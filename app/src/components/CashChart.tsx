import { useId, useLayoutEffect, useRef, useState } from "react";
import { CAP_MONTHS, type Forecast } from "../lib/runway";
import { cn, money } from "../lib/utils";

/** As high as the window has room for, so the page ends near its bottom. */
const roomFor = () => Math.min(480, Math.max(260, window.innerHeight - 460));
const PAD = { top: 12, right: 12, bottom: 26, left: 52 };

const short = (n: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Round steps for the vertical axis: 1, 2, 2.5 or 5 times a power of ten. */
function axisStep(max: number): number {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5, 10].find((s) => s * power >= rough) ?? 10) * power;
}

function stopLabel(i: number, today: Date): string {
  if (i === 0) return "Today";
  return new Date(today.getFullYear(), today.getMonth() + i, 1).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const cashAt = (f: Forecast, i: number) => (f.starts[i] ? money(f.starts[i].cash) : "Out of cash");

/** Cash over time: today's path, and the plan when there is one. */
export default function CashChart({ base, plan, today, summary }: { base: Forecast; plan: Forecast | null; today: Date; summary: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(roomFor);
  const [picked, setPicked] = useState<number | null>(null);
  const clip = useId();

  useLayoutEffect(() => {
    const el = box.current!;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    const taller = () => setHeight(roomFor());
    window.addEventListener("resize", taller);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", taller);
    };
  }, []);

  const lines = plan ? [base, plan] : [base];
  const ends = lines.map((f) => f.months);
  const longest = Math.max(0, ...ends.map((m) => m ?? 0));
  // Up to where cash runs out, and a bit more. When it doesn't, two years, or past the month the company turns profitable.
  const span = Math.min(CAP_MONTHS, ends.includes(null) ? Math.max(24, longest + 6, ...lines.map((f) => (f.profitableFrom ?? 0) + 6)) : Math.max(3, longest * 1.08));
  const stops = lines.reduce((a, b) => (a.starts.length > b.starts.length ? a : b)).starts.filter((s) => s.at <= span);
  // Fast growth would flatten everything else, so the line may leave the top. A raise is one step, and is shown whole.
  const afterStep = Math.max(0, ...lines.flatMap((f) => f.line.filter((p, i) => i > 0 && p.at === f.line[i - 1].at && p.cash > f.line[i - 1].cash).map((p) => p.cash)));
  const peaks = lines.map((f) => Math.max(0, ...f.line.filter((p) => p.at <= span).map((p) => p.cash)));
  const top = Math.max(1, Math.min(Math.max(...peaks), Math.max(afterStep, 2.5 * peaks[0]) || Infinity));
  const step = axisStep(top);
  const yMax = Math.ceil(top / step) * step;

  const right = Math.max(PAD.left + 1, width - PAD.right);
  const bottom = height - PAD.bottom;
  const x = (at: number) => PAD.left + (at / span) * (right - PAD.left);
  const y = (cash: number) => bottom - (cash / yMax) * (bottom - PAD.top);
  const path = (f: Forecast) => f.line.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.cash).toFixed(1)}`).join("");

  // Month names where they fit, always on the same months of the year.
  const perMonth = (right - PAD.left) / span;
  const every = [1, 2, 3, 6, 12, 24].find((n) => n * perMonth >= 46) ?? 24;
  const ticks = stops.flatMap((s, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
    const n = d.getFullYear() * 12 + d.getMonth();
    if (i === 0 || n % every || x(s.at) - PAD.left < 40 || right - x(s.at) < 12) return [];
    return [{ at: s.at, label: d.getMonth() === 0 ? String(d.getFullYear()) : d.toLocaleDateString(undefined, { month: "short" }) }];
  });

  const last = Math.max(0, stops.length - 1);
  const at = picked === null ? null : Math.min(picked, last);
  const pick = (clientX: number) => {
    const px = clientX - box.current!.getBoundingClientRect().left;
    let best = 0;
    stops.forEach((s, i) => {
      if (Math.abs(x(s.at) - px) < Math.abs(x(stops[best].at) - px)) best = i;
    });
    setPicked(best);
  };

  function onKey(e: React.KeyboardEvent) {
    const from = at ?? 0;
    const to = { ArrowRight: from + 1, ArrowUp: from + 1, ArrowLeft: from - 1, ArrowDown: from - 1, PageUp: from + 12, PageDown: from - 12, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setPicked(Math.min(last, Math.max(0, to)));
  }

  const spoken = `${stopLabel(at ?? 0, today)}. Today's path: ${cashAt(base, at ?? 0)}.${plan ? ` With your plan: ${cashAt(plan, at ?? 0)}.` : ""}`;
  const stroke = (f: Forecast) => (f === plan || !plan ? "rgb(var(--fg))" : "rgb(var(--fg-3))");

  return (
    <div
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Cash month by month. Use the arrow keys."
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at ?? 0}
      aria-valuetext={spoken}
      onKeyDown={onKey}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && setPicked((p) => p ?? 0)}
      onBlur={() => setPicked(null)}
      onPointerMove={(e) => pick(e.clientX)}
      onPointerLeave={() => setPicked(null)}
      className="relative w-full"
      style={{ height: height }}
    >
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={summary} className="block">
          <clipPath id={clip}>
            <rect x={PAD.left} y={PAD.top - 2} width={right - PAD.left} height={bottom - PAD.top + 8} />
          </clipPath>
          {Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={right} y1={y(v)} y2={y(v)} stroke="rgb(var(--border))" />
              <text x={PAD.left - 10} y={y(v)} dy="0.32em" textAnchor="end" className="tabular fill-subtle text-2xs">
                {short(v)}
              </text>
            </g>
          ))}
          <text x={PAD.left} y={height - 6} className="fill-subtle text-2xs">
            Today
          </text>
          {ticks.map((t) => (
            <text key={t.at} x={x(t.at)} y={height - 6} textAnchor="middle" className="fill-subtle text-2xs">
              {t.label}
            </text>
          ))}
          <g clipPath={`url(#${clip})`}>
            {lines.map((f) => (
              <path key={f === plan ? "plan" : "base"} d={path(f)} fill="none" stroke={stroke(f)} strokeDasharray={plan && f !== plan ? "2 6" : undefined} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
          </g>
          {lines.map(
            (f) => f.months !== null && <circle key={f === plan ? "plan" : "base"} cx={x(f.months)} cy={y(0)} r={4} fill={stroke(f)} stroke="rgb(var(--bg-2))" strokeWidth={2} />,
          )}
          {at !== null && stops[at] && (
            <g>
              <line x1={x(stops[at].at)} x2={x(stops[at].at)} y1={PAD.top} y2={bottom} stroke="rgb(var(--fg-3))" />
              {lines.map((f) => {
                const s = f.starts[at];
                return s && s.cash <= yMax ? (
                  <circle key={f === plan ? "plan" : "base"} cx={x(s.at)} cy={y(s.cash)} r={4} fill={stroke(f)} stroke="rgb(var(--bg-2))" strokeWidth={2} />
                ) : null;
              })}
            </g>
          )}
        </svg>
      )}
      {at !== null && stops[at] && (
        <div
          aria-hidden
          className={cn("pointer-events-none absolute top-2 whitespace-nowrap rounded-lg border border-base bg-base px-3 py-2 text-xs")}
          style={x(stops[at].at) > width / 2 ? { right: width - x(stops[at].at) + 12 } : { left: x(stops[at].at) + 12 }}
        >
          <div className="mb-1 text-subtle">{stopLabel(at, today)}</div>
          {lines.map((f) => (
            <div key={f === plan ? "plan" : "base"} className="flex items-center gap-2">
              <span className="h-0.5 w-3 rounded-full" style={{ background: stroke(f) }} />
              <span className="tabular font-medium text-fg">{cashAt(f, at)}</span>
              <span className="text-subtle">{f === plan ? "with your plan" : "today's path"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The same numbers as text, for anyone who would rather read than look at a line. */
export function CashTable({ base, plan, today }: { base: Forecast; plan: Forecast | null; today: Date }) {
  const rows = Math.min(61, Math.max(base.starts.length, plan?.starts.length ?? 0) + 1);
  const cell = "py-1 pr-4 text-right tabular";
  return (
    <details className="mt-3 text-xs text-muted">
      <summary className="hit w-fit list-none text-muted underline underline-offset-4 transition-colors hover:text-fg active:opacity-60 [&::-webkit-details-marker]:hidden">Show as a table</summary>
      <div className="mt-2 max-h-64 overflow-y-auto" tabIndex={0} role="region" aria-label="Cash month by month, as a table">
        <table className="w-full">
          <thead>
            <tr className="text-subtle">
              <th scope="col" className="py-1 text-left font-normal">Date</th>
              <th scope="col" className={cn(cell, "font-normal")}>Today's path</th>
              {plan && <th scope="col" className={cn(cell, "font-normal")}>With your plan</th>}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, i) => (
              <tr key={i} className="border-t border-base">
                <th scope="row" className="py-1 text-left font-normal">{stopLabel(i, today)}</th>
                <td className={cell}>{cashAt(base, i)}</td>
                {plan && <td className={cell}>{cashAt(plan, i)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
