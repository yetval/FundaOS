import { useState } from "react";
import type { Metrics } from "../lib/api";
import { monthKey } from "../lib/runway";
import { cn, money } from "../lib/utils";
import { Card } from "./ui";

const HEIGHT = 132;
const name = (month: string, style: "short" | "long" = "short") => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, style === "short" ? { month: "short" } : { month: "long", year: "numeric" });
};

/** The same every month. Then a chart of it says nothing, and one sentence on the page is enough. */
export const isSteady = ({ spending, monthly_expenses }: Metrics) => monthly_expenses !== null && spending?.projection?.trend_pct === 0 && (spending.history?.length ?? 0) >= 3;

/** What was spent in each full month, and what the next ones are expected to cost. */
export default function SpendingCard({ metrics: m }: { metrics: Metrics }) {
  const [at, setAt] = useState<number | null>(null);
  const { history = [], projection } = m.spending ?? {};
  if (!projection || m.monthly_expenses === null || (isSteady(m) && !m.runway_notes?.length)) return null;
  // This month isn't over, so it's shown at the average.
  const bars = [...history.map((h) => ({ ...h, ahead: false })), { month: monthKey(new Date()), out: m.monthly_expenses, ahead: true }, ...projection.months.map((p) => ({ month: p.month, out: p.out, ahead: true }))];
  const top = Math.max(1, ...bars.map((b) => b.out));
  const trend = projection.trend_pct;
  const last = projection.months.at(-1)!;
  const shown = at === null ? null : bars[at];
  const days = m.spending?.window_days ?? 90;
  const notes = m.runway_notes ?? [];

  return (
    <Card title="Spending">
      <p className="text-sm text-muted">
        {money(m.monthly_expenses)} a month on average, over the last {days >= 89 ? "three months" : `${days} days`}.{" "}
        {trend === 0
          ? history.length < 3
            ? "Showing a trend takes three full months."
            : "Steady, so the forecast keeps it there."
          : `${trend > 0 ? "Rising" : "Falling"} by about ${Math.abs(trend)}% a month, so the forecast goes to ${money(last.out)} by ${name(last.month, "long")} and stays there.`}
      </p>
      {notes.map((note) => (
        <p key={note} className="mt-1 text-sm text-muted">
          {note}
        </p>
      ))}
      {!isSteady(m) && (
        <>
      <div className="mt-4 h-4 text-xs text-subtle" aria-live="polite">
        {shown ? (
          <>
            {name(shown.month, "long")}: <span className="tabular text-fg">{money(shown.out)}</span>
            {shown.ahead ? " expected" : " spent"}
          </>
        ) : (
          <span className="flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-fg" /> Spent
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm border border-[rgb(var(--fg-3))]" /> Expected
            </span>
          </span>
        )}
      </div>
      <div className="mt-2 flex items-end gap-0.5" style={{ height: HEIGHT }} onPointerLeave={() => setAt(null)}>
        {bars.map((b, i) => (
          <button
            key={`${b.month}-${b.ahead}`}
            type="button"
            aria-label={`${name(b.month, "long")}: ${money(b.out)} ${b.ahead ? "expected" : "spent"}`}
            onPointerEnter={() => setAt(i)}
            onFocus={() => setAt(i)}
            onBlur={() => setAt(null)}
            className="group/bar flex h-full min-w-0 flex-1 cursor-default items-end justify-center"
          >
            <span
              className={cn("w-full max-w-6 rounded-t transition-opacity", b.ahead ? "border border-b-0 border-[rgb(var(--fg-3))]" : "bg-fg", at !== null && at !== i && "opacity-40")}
              style={{ height: Math.max(2, (b.out / top) * (HEIGHT - 4)) }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex gap-0.5" aria-hidden>
        {bars.map((b) => (
          <span key={`${b.month}-${b.ahead}`} className="min-w-0 flex-1 truncate text-center text-2xs text-subtle">
            {name(b.month)}
          </span>
        ))}
      </div>
      <p className="mt-3 text-xs text-subtle">From Mercury, without transfers between your own accounts.</p>
        </>
      )}
    </Card>
  );
}
