import { Activity, ArrowRight, Code2, GitCommit, GitPullRequest, Mail, RefreshCw, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Chip, ErrorNote, StatusDot } from "../../components/ui";
import { api, type BriefItem, type Metrics } from "../../lib/api";
import { useApp } from "../../lib/app";
import { useAsync } from "../../lib/useAsync";
import { cn, modKey, money, openExternal, timeAgo } from "../../lib/utils";

const KIND_ICON = { email: Mail, metric: TrendingUp, system: Activity, code: Code2, other: Sparkles };

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center px-4 text-center text-sm text-subtle">{children}</div>;
}

function Loading() {
  return (
    <div className="space-y-3 px-4 pt-1" aria-busy="true">
      {[78, 62, 70].map((w, i) => (
        <div key={i} className="space-y-1.5">
          <div className="h-3 animate-pulse rounded bg-base-3" style={{ width: `${w}%` }} />
          <div className="h-2.5 animate-pulse rounded bg-base-3" style={{ width: `${w - 25}%` }} />
        </div>
      ))}
    </div>
  );
}

// ---- Morning brief ----

function briefTarget(item: BriefItem): string | null {
  if (item.kind === "email" && item.ref_id) return `/inbox?id=${encodeURIComponent(item.ref_id)}`;
  if (item.kind === "system") return `/systems${item.ref_id ? `?incident=${item.ref_id}` : ""}`;
  return null;
}

export function BriefPanel() {
  const navigate = useNavigate();
  const brief = useAsync(() => api.brief().then((r) => r.brief), []);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      brief.setData((await api.refreshBrief()).brief);
    } catch (e) {
      setError(e as Error);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3 px-4 pb-2">
        <p className="text-[15px] font-medium leading-snug tracking-[-0.01em] text-fg">
          {brief.data ? brief.data.headline : brief.loading ? "Putting your day together…" : "No brief yet today."}
        </p>
        <button
          onClick={refresh}
          disabled={refreshing}
          title="Refresh"
          className="shrink-0 rounded-md p-1 text-subtle hover:bg-base-3 hover:text-fg disabled:opacity-50"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
        </button>
      </div>
      <ErrorNote error={error || brief.error} className="mx-4 mb-2" />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!brief.data && !brief.loading && (
          <div className="px-2">
            <Button variant="secondary" onClick={refresh} loading={refreshing} className="w-full">
              Generate today's brief
            </Button>
          </div>
        )}
        {brief.data?.items.map((item, i) => {
          const Icon = KIND_ICON[item.kind] ?? Sparkles;
          const target = briefTarget(item);
          return (
            <button
              key={`${brief.data!.id}-${i}`}
              onClick={() => target && navigate(target)}
              className={cn(
                "group flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left transition-colors duration-150",
                target ? "hover:bg-base-3" : "cursor-default",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md",
                  item.priority === "high" ? "bg-accent-soft text-accent" : "bg-base-3 text-subtle",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  {item.title}
                  {item.priority === "high" && <span className="text-[11px] font-medium text-accent">Needs you</span>}
                </div>
                <div className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted">{item.detail}</div>
              </div>
              {target && <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-subtle opacity-0 group-hover:opacity-100" />}
            </button>
          );
        })}
        {brief.data && <div className="px-2 pt-1 text-[11px] text-subtle">Updated {timeAgo(brief.data.created_at)}</div>}
      </div>
    </div>
  );
}

// ---- Revenue ----

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="min-w-[140px] flex-1 px-4 py-1">
      <div className="text-[12px] text-subtle">{label}</div>
      <div className={cn("tabular mt-0.5 text-[22px] font-semibold tracking-[-0.02em] text-fg", tone === "bad" && "text-bad")}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

function runwayLabel(m: Metrics): string {
  if (m.runway_months !== null) return `${m.runway_months} mo`;
  if (m.net_burn !== undefined && m.net_burn <= 0) return "Profitable";
  return "—";
}

export function MetricsPanel() {
  const metrics = useAsync(() => api.metrics(), []);
  const m = metrics.data;
  if (metrics.error) return <ErrorNote error={metrics.error} className="m-4" />;
  if (!m) return <Loading />;
  if (!m.connected) return <Empty>Connect Stripe in Settings to see MRR, new customers and churn.</Empty>;
  const change = m.mrr_change_pct;
  return (
    <div className="flex h-full flex-wrap content-start gap-y-3 divide-x divide-[rgb(var(--border))] overflow-y-auto pb-3">
      <Tile
        label="MRR"
        value={money(m.mrr, m.currency)}
        sub={
          change !== null && change !== undefined ? (
            <span className={cn("inline-flex items-center gap-1", change >= 0 ? "text-good" : "text-bad")}>
              {change >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {change >= 0 ? "+" : ""}
              {change}% this week
            </span>
          ) : (
            "vs last week"
          )
        }
      />
      <Tile label="New customers" value={String(m.new_customers_30d ?? "—")} sub="last 30 days" />
      <Tile
        label="Churn"
        value={String(m.churned_30d ?? "—")}
        sub={m.churned_mrr_30d ? `${money(m.churned_mrr_30d, m.currency)} MRR lost` : "last 30 days"}
        tone={(m.churned_30d ?? 0) > 3 ? "bad" : undefined}
      />
      <Tile label="Runway" value={runwayLabel(m)} sub={m.net_burn && m.net_burn > 0 ? `${money(m.net_burn)} net burn / mo` : m.note ?? ""} tone={m.runway_months !== null && m.runway_months < 9 ? "bad" : undefined} />
    </div>
  );
}

// ---- Runway ----

export function RunwayPanel() {
  const navigate = useNavigate();
  const metrics = useAsync(() => api.metrics(), []);
  const m = metrics.data;
  if (metrics.error) return <ErrorNote error={metrics.error} className="m-4" />;
  if (!m) return <Loading />;
  if (m.cash_on_hand === null || m.monthly_expenses === null) {
    return (
      <Empty>
        <span>
          Add your cash and monthly expenses in{" "}
          <button className="text-accent hover:underline" onClick={() => navigate("/settings")}>
            Settings
          </button>
          .
        </span>
      </Empty>
    );
  }
  const months = m.runway_months;
  const low = months !== null && months < 9;
  const pct = months === null ? 100 : Math.min(100, (months / 24) * 100);
  return (
    <div className="flex h-full flex-col justify-center px-4 pb-4">
      <div className={cn("tabular text-[34px] font-semibold tracking-[-0.03em] text-fg", low && "text-bad")}>{runwayLabel(m)}</div>
      <div className="mt-1 text-xs text-muted">
        {money(m.cash_on_hand)} cash · {m.net_burn !== undefined && m.net_burn > 0 ? `${money(m.net_burn)} net burn / mo` : "not burning cash"}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-base-3">
        <div className={cn("h-full rounded-full", low ? "bg-bad" : "bg-accent")} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-subtle">
        <span>0</span>
        <span>24 months</span>
      </div>
    </div>
  );
}

// ---- Inbox ----

export function InboxPanel() {
  const navigate = useNavigate();
  const inbox = useAsync(async () => {
    await api.syncInbox().catch(() => undefined);
    const [urgent, reply] = await Promise.all([api.inbox("urgent"), api.inbox("reply")]);
    return [...urgent.emails, ...reply.emails];
  }, []);
  if (inbox.error) return <ErrorNote error={inbox.error} className="m-4" />;
  if (!inbox.data) return <Loading />;
  if (inbox.data.length === 0) return <Empty>Inbox zero. Nothing needs a reply.</Empty>;
  return (
    <div className="h-full space-y-1 overflow-y-auto px-2 pb-3">
      {inbox.data.map((e) => (
        <button
          key={e.id}
          onClick={() => navigate(`/inbox?id=${encodeURIComponent(e.id)}`)}
          className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left hover:bg-base-3"
        >
          <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", e.lane === "urgent" ? "bg-accent" : "bg-base-3")} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[13px] font-medium text-fg">{e.from_name || e.from_email}</span>
              <span className="shrink-0 text-[11px] text-subtle">{timeAgo(e.received_at)}</span>
            </div>
            <div className="truncate text-xs text-muted">{e.summary || e.subject}</div>
          </div>
          {e.has_draft && <Chip tone="accent">Draft</Chip>}
        </button>
      ))}
    </div>
  );
}

// ---- Systems ----

export function SystemsPanel() {
  const navigate = useNavigate();
  const systems = useAsync(() => api.systems(), []);
  const d = systems.data;
  if (systems.error) return <ErrorNote error={systems.error} className="m-4" />;
  if (!d) return <Loading />;
  if (d.monitors.length === 0)
    return (
      <Empty>
        <button className="text-accent hover:underline" onClick={() => navigate("/systems")}>
          Add a website to watch
        </button>
      </Empty>
    );
  const open = d.incidents.filter((i) => !i.resolved_at);
  const recent = d.incidents.slice(0, 2);
  return (
    <div className="h-full overflow-y-auto px-4 pb-4">
      <div className="space-y-1.5">
        {d.monitors.map((m) => (
          <button key={m.id} onClick={() => navigate("/systems")} className="flex w-full items-center gap-2.5 text-left">
            <StatusDot status={m.status} />
            <span className="flex-1 truncate text-[13px] text-fg">{m.name}</span>
            <span className="tabular text-[12px] text-subtle">
              {m.uptime_24h !== null ? `${m.uptime_24h}%` : ""} {m.latency_ms !== null ? `· ${m.latency_ms}ms` : ""}
            </span>
          </button>
        ))}
      </div>
      {(open.length > 0 || recent.length > 0) && (
        <div className="mt-3 space-y-1.5 border-t border-base pt-3">
          {(open.length > 0 ? open : recent).map((i) => (
            <button
              key={i.id}
              onClick={() => navigate(`/systems?incident=${i.id}`)}
              className="-mx-2 block w-[calc(100%+1rem)] rounded-lg px-2 py-1.5 text-left text-[12px] text-muted transition-colors duration-150 hover:bg-base-3 hover:text-fg"
            >
              <span className={cn("font-medium", i.resolved_at ? "text-fg" : "text-bad")}>
                {i.monitor} {i.resolved_at ? "was down" : "is down"}
              </span>{" "}
              · {timeAgo(i.started_at)}
              {i.summary && <div className="mt-0.5 line-clamp-2">{i.summary}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Shipping (GitHub) ----

export function GithubPanel() {
  const activity = useAsync(() => api.githubActivity(7), []);
  if (activity.error) {
    if ((activity.error as { status?: number }).status === 409) return <Empty>Connect GitHub in Settings to see what shipped.</Empty>;
    return <ErrorNote error={activity.error} className="m-4" />;
  }
  if (!activity.data) return <Loading />;
  const prs = activity.data.repos.flatMap((r) => r.merged_pull_requests.map((p) => ({ ...p, repo: r.repo })));
  const commits = activity.data.repos.flatMap((r) => r.commits.map((c) => ({ ...c, repo: r.repo })));
  if (prs.length === 0 && commits.length === 0) return <Empty>Nothing shipped in the last 7 days.</Empty>;
  return (
    <div className="h-full overflow-y-auto px-2 pb-3">
      <div className="px-2 pb-1 text-[12px] text-subtle">{prs.length} merged this week</div>
      {prs.map((p) => (
        <button
          key={`${p.repo}#${p.number}`}
          onClick={() => void openExternal(p.url)}
          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-base-3"
        >
          <GitPullRequest className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] text-fg">{p.title}</div>
            <div className="text-[11px] text-subtle">
              #{p.number} · {p.repo} · {timeAgo(p.merged_at)}
            </div>
          </div>
        </button>
      ))}
      {commits.length > 0 && <div className="px-2 pb-1 pt-3 text-[12px] text-subtle">Recent commits</div>}
      {commits.slice(0, 10).map((c) => (
        <button
          key={`${c.repo}-${c.sha}`}
          onClick={() => void openExternal(c.url)}
          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-base-3"
        >
          <GitCommit className="mt-0.5 h-3.5 w-3.5 shrink-0 text-subtle" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] text-fg">{c.message.split("\n")[0]}</div>
            <div className="text-[11px] text-subtle">
              {c.author ?? "unknown"} · {timeAgo(c.date)}
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

// ---- Investor update ----

export function InvestorsPanel() {
  const navigate = useNavigate();
  const updates = useAsync(() => api.updates(), []);
  if (updates.error) return <ErrorNote error={updates.error} className="m-4" />;
  if (!updates.data) return <Loading />;
  const latest = updates.data.updates[0];
  const lastSent = updates.data.updates.find((u) => u.status === "sent");
  return (
    <div className="flex h-full flex-col justify-between px-4 pb-4">
      <div className="text-sm text-muted">
        {latest?.status === "draft" ? (
          <>
            <div className="font-medium text-fg">{latest.subject}</div>
            <div className="mt-0.5 text-xs">Draft ready, waiting for your review.</div>
          </>
        ) : lastSent ? (
          <>
            Last update sent <span className="text-fg">{timeAgo(lastSent.sent_at)}</span> to {lastSent.recipients.length} investor
            {lastSent.recipients.length === 1 ? "" : "s"}.
          </>
        ) : (
          "No update sent yet. FundaOS drafts it from your real numbers."
        )}
      </div>
      <Button
        variant={latest?.status === "draft" ? "primary" : "secondary"}
        className="mt-3 w-full"
        onClick={() => navigate(latest?.status === "draft" ? "/updates" : "/updates?new=1")}
      >
        {latest?.status === "draft" ? "Review draft" : "Draft this month's update"}
      </Button>
    </div>
  );
}

// ---- Ask ----

const SUGGESTIONS = ["Why did MRR move this week?", "Who are my biggest customers?", "What shipped since Monday?"];

export function AskPanel() {
  const { ask, me } = useApp();
  const [q, setQ] = useState("");
  const aiOff = me?.server && !me.server.ai_enabled;
  return (
    <div className="flex h-full flex-col px-4 pb-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask(q);
          setQ("");
        }}
        className="flex items-center gap-2 rounded-xl border border-base bg-base px-3 py-2 focus-within:border-accent"
      >
        <Sparkles className="h-4 w-4 shrink-0 text-accent" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask anything about the business"
          className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
        <kbd className="rounded border border-base px-1.5 text-[10px] text-subtle">{modKey}K</kbd>
      </form>
      <div className="mt-2 flex min-h-0 flex-wrap gap-1.5 overflow-hidden">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => void ask(s)} className="rounded-full border border-base px-2.5 py-1 text-xs text-muted hover:text-fg">
            {s}
          </button>
        ))}
      </div>
      {aiOff && <div className="mt-auto pt-2 text-[11px] text-subtle">Answers need an AI key on the server.</div>}
    </div>
  );
}
