import { TrendingDown, TrendingUp } from "lucide-react";
import type { Metrics } from "../lib/api";
import { cn, money } from "../lib/utils";

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="min-w-0 flex-1 rounded-2xl border border-base bg-base-2 px-5 py-4">
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-subtle">{label}</div>
      <div className={cn("mt-1.5 text-2xl font-semibold tabular-nums text-base", tone === "bad" && "text-bad")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export default function MetricsStrip({ metrics }: { metrics: Metrics | null }) {
  if (!metrics) {
    return (
      <div className="flex gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[92px] flex-1 animate-pulse rounded-2xl border border-base bg-base-2" />
        ))}
      </div>
    );
  }
  if (!metrics.connected) {
    return (
      <div className="rounded-2xl border border-dashed border-base px-5 py-4 text-sm text-muted">
        Connect Stripe in Settings to see MRR, new customers, churn and runway here.
      </div>
    );
  }
  const change = metrics.mrr_change_pct;
  const runwayLow = metrics.runway_months !== null && metrics.runway_months < 9;
  return (
    <div className="flex flex-wrap gap-3">
      <Tile
        label="MRR"
        value={money(metrics.mrr, metrics.currency)}
        sub={
          change !== null && change !== undefined ? (
            <span className={cn("inline-flex items-center gap-1", change >= 0 ? "text-good" : "text-bad")}>
              {change >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
              {change >= 0 ? "+" : ""}
              {change}% this week
            </span>
          ) : (
            "vs last week"
          )
        }
      />
      <Tile label="New customers" value={String(metrics.new_customers_30d ?? "—")} sub="last 30 days" />
      <Tile
        label="Churn"
        value={String(metrics.churned_30d ?? "—")}
        sub={metrics.churned_mrr_30d ? `${money(metrics.churned_mrr_30d, metrics.currency)} MRR lost, 30d` : "last 30 days"}
        tone={(metrics.churned_30d ?? 0) > 3 ? "bad" : undefined}
      />
      <Tile
        label="Runway"
        value={metrics.runway_months !== null ? `${metrics.runway_months} mo` : metrics.net_burn !== undefined && metrics.net_burn <= 0 ? "Profitable" : "—"}
        sub={metrics.net_burn !== undefined && metrics.net_burn > 0 ? `${money(metrics.net_burn)} net burn / mo` : metrics.note ?? ""}
        tone={runwayLow ? "bad" : undefined}
      />
    </div>
  );
}
