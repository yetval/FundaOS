import { motion } from "framer-motion";
import { Activity, ArrowRight, Code2, Mail, RefreshCw, Sparkles, TrendingUp } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import MetricsStrip from "../components/MetricsStrip";
import { Button, Card, ErrorNote, StatusDot } from "../components/ui";
import { api, type BriefItem } from "../lib/api";
import { useApp } from "../lib/app";
import { useAsync } from "../lib/useAsync";
import { cn, greeting, modKey, timeAgo } from "../lib/utils";

const KIND_ICON = { email: Mail, metric: TrendingUp, system: Activity, code: Code2, other: Sparkles };

function BriefCard({ item, index }: { item: BriefItem; index: number }) {
  const navigate = useNavigate();
  const Icon = KIND_ICON[item.kind] ?? Sparkles;
  const target =
    item.kind === "email" && item.ref_id
      ? `/inbox?id=${encodeURIComponent(item.ref_id)}`
      : item.kind === "system"
        ? `/systems${item.ref_id ? `?incident=${item.ref_id}` : ""}`
        : null;
  return (
    <motion.button
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06, duration: 0.3 }}
      onClick={() => target && navigate(target)}
      className={cn(
        "group flex w-full items-start gap-4 rounded-2xl border border-base bg-base-2 px-5 py-4 text-left transition-colors",
        target && "hover:border-accent/50",
        item.priority === "high" && "border-l-4 border-l-[rgb(var(--accent))]",
      )}
    >
      <div
        className={cn(
          "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
          item.priority === "high" ? "bg-accent-soft text-accent" : "bg-base-3 text-muted",
        )}
      >
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold text-base">{item.title}</div>
        <div className="mt-0.5 text-sm leading-relaxed text-muted">{item.detail}</div>
      </div>
      {target && <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />}
    </motion.button>
  );
}

export default function Today() {
  const { me, setCommandOpen } = useApp();
  const brief = useAsync(() => api.brief().then((r) => r.brief), []);
  const metrics = useAsync(() => api.metrics(), []);
  const systems = useAsync(() => api.systems(), []);

  const navigate = useNavigate();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<Error | null>(null);

  async function refresh() {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const r = await api.refreshBrief();
      brief.setData(r.brief);
      void metrics.reload();
      void systems.reload();
    } catch (e) {
      setRefreshError(e as Error);
    } finally {
      setRefreshing(false);
    }
  }

  const firstName = (me?.name || "").split(" ")[0];
  const anyDown = systems.data?.monitors.some((m) => m.status === "down");
  const highCount = brief.data?.items.filter((i) => i.priority === "high").length ?? 0;

  return (
    <div className="mx-auto max-w-5xl px-8 pb-16 pt-10">
      <div className="flex items-start justify-between gap-6">
        <div>
          <motion.h1
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-3xl font-semibold tracking-tight text-base"
          >
            {greeting()}
            {firstName ? `, ${firstName}` : ""}.
          </motion.h1>
          <p className="mt-2 text-lg text-muted">
            {brief.data ? brief.data.headline : brief.loading ? "Putting your day together…" : "Your brief will appear here."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {systems.data && systems.data.monitors.length > 0 && (
            <button
              onClick={() => navigate("/systems")}
              className="flex items-center gap-2 rounded-full border border-base bg-base-2 px-3 py-1.5 text-xs text-muted hover:text-base"
            >
              <StatusDot status={anyDown ? "down" : "up"} />
              {anyDown ? "Something is down" : "All systems up"}
            </button>
          )}
          <Button variant="secondary" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> {refreshing ? "Thinking…" : "Refresh"}
          </Button>
        </div>
      </div>

      <div className="mt-8">
        <MetricsStrip metrics={metrics.data} />
        <ErrorNote error={metrics.error} className="mt-3" />
      </div>

      <div className="mt-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-subtle">
            {highCount > 0 ? `${highCount} need${highCount === 1 ? "s" : ""} you` : "Your brief"}
          </h2>
          {brief.data && <span className="text-xs text-subtle">Updated {timeAgo(brief.data.created_at)}</span>}
        </div>
        <ErrorNote error={refreshError || brief.error} className="mb-3" />
        {!brief.data && (
          <div className="space-y-3">
            {(brief.loading || refreshing) &&
              [0, 1, 2].map((i) => <div key={i} className="h-[76px] animate-pulse rounded-2xl border border-base bg-base-2" />)}
            {!brief.loading && !refreshing && (
              <Card className="px-5 py-4 text-sm text-muted">
                No brief yet today.{" "}
                <button className="text-accent hover:underline" onClick={refresh}>
                  Generate it now
                </button>
                .
              </Card>
            )}
          </div>
        )}
        <div className="space-y-3">
          {brief.data?.items.map((item, i) => <BriefCard key={`${brief.data!.id}-${i}`} item={item} index={i} />)}
        </div>
      </div>

      <button
        onClick={() => setCommandOpen(true)}
        className="mt-10 flex w-full items-center gap-3 rounded-2xl border border-dashed border-base px-5 py-4 text-left text-sm text-subtle hover:border-accent/50 hover:text-base"
      >
        <Sparkles className="h-4 w-4 text-accent" />
        <span className="flex-1">Ask anything about the business</span>
        <kbd className="rounded border border-base px-1.5 text-[10px]">{modKey}K</kbd>
      </button>
    </div>
  );
}
