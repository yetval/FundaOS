import { ChevronRight, Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AiKeyNote from "../../components/AiKeyNote";
import FixButton from "../../components/inbox/FixButton";
import Roll from "../../components/Roll";
import { Bone, Button, ErrorNote, StatusDot } from "../../components/ui";
import { api, ApiError, type AIPrep, type MeetingPrep, type Metrics } from "../../lib/api";
import { useApp } from "../../lib/app";
import { looksLikeBug } from "../../lib/day";
import { loadInbox, syncInbox, useInbox, warmEmail } from "../../lib/inbox";
import { CAP_MONTHS, EMPTY_PLAN, forecast, monthKey, monthsText, round1, runwaySource, startingPoint, untilText } from "../../lib/runway";
import { roleDef, roleOf } from "../roles";
import { settingsLink } from "../../lib/settings";
import { useAsync } from "../../lib/useAsync";
import { clock, cn, modKey, money, openExternal, timeAgo } from "../../lib/utils";

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center px-4 text-center text-sm text-subtle">{children}</div>;
}

/** Nothing set up yet: what would show here, and the way to it. */
function SetUp({ to, action, children }: { to: string; action: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col items-start gap-3 overflow-y-auto px-6 pb-4 *:shrink-0">
      <p className="max-w-sm text-sm leading-relaxed text-subtle">{children}</p>
      <Button onClick={() => navigate(to)}>{action}</Button>
    </div>
  );
}

function Loading() {
  return (
    <div className="appear-late space-y-4 px-6 pt-1" aria-busy="true" aria-label="Loading">
      {[78, 62, 70].map((w) => (
        <div key={w} className="space-y-2">
          <Bone style={{ width: `${w}%` }} />
          <Bone className="h-2.5" style={{ width: `${w - 25}%` }} />
        </div>
      ))}
    </div>
  );
}

function LoadingNumbers({ count }: { count: number }) {
  return (
    <div className="appear-late flex h-full gap-4 px-6 pt-1" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex-1 space-y-2.5">
          <Bone className="h-2.5 w-16" />
          <Bone className="h-6 w-24" />
          <Bone className="h-2.5 w-20" />
        </div>
      ))}
    </div>
  );
}

// ---- Revenue ----

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="min-w-[140px] flex-1 px-6">
      <div className="text-xs text-subtle">{label}</div>
      <div className={cn("tabular mt-1 text-2xl font-medium tracking-[-0.03em] text-fg", tone === "bad" && "text-bad")}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-subtle">{sub}</div>}
    </div>
  );
}

function runwayLabel(m: Metrics): string {
  if (m.runway_months !== null) return monthsText(m.runway_months);
  if ((m.cash_on_hand ?? 0) < 0) return monthsText(0); // overdrawn, as on the runway page
  if (m.net_burn !== undefined && m.net_burn <= 0) return "Profitable";
  return "—";
}

export function MetricsPanel() {
  const metrics = useAsync("metrics", () => api.metrics());
  const m = metrics.data;
  if (metrics.error) return <ErrorNote error={metrics.error} className="m-4" />;
  if (!m) return <LoadingNumbers count={4} />;
  if (!m.connected) return <SetUp to={settingsLink("stripe")} action="Connect Stripe">See MRR, new customers and churn here.</SetUp>;
  const change = m.mrr_change_pct;
  return (
    <div className="flex h-full flex-wrap content-start gap-y-4 overflow-y-auto pb-4">
      <Tile
        label="MRR"
        value={money(m.mrr, m.currency)}
        sub={
          change !== null && change !== undefined ? (
            <span className={cn("inline-flex items-center gap-1", change >= 0 ? "text-subtle" : "text-bad")}>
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
  const metrics = useAsync("metrics", () => api.metrics());
  const [hires, setHires] = useState(0);
  const [cost, setCost] = useState(12000);
  const m = metrics.data;
  if (metrics.error) return <ErrorNote error={metrics.error} className="m-4" />;
  if (!m) return <LoadingNumbers count={1} />;
  const now = startingPoint(m);
  if (!now) return <SetUp to={settingsLink("mercury")} action="Link Mercury">See how long your money lasts, from what you really spend. Or type in your cash and expenses in Settings.</SetUp>;
  // "What if we hire", starting today. The runway page keeps a full plan.
  const { cash, burn } = now;
  const extra = hires * cost;
  const today = new Date();
  const tried = forecast(now, extra > 0 ? { ...EMPTY_PLAN, hires: [{ id: "tried", name: "", start: monthKey(today), monthly: extra }] } : EMPTY_PLAN, today);
  const shown = { ...m, net_burn: burn + extra, runway_months: extra > 0 ? (tried.months === null ? null : round1(tried.months)) : m.runway_months };
  const months = shown.runway_months;
  const low = months !== null && months < 9;
  const share = (n: number | null) => (n === null ? 100 : Math.min(100, (n / 24) * 100));
  const step = "flex h-7 w-7 items-center justify-center rounded-md bg-base-3 text-fg transition-[background-color,opacity,scale] duration-150 hover:bg-base-4 active:scale-90 disabled:pointer-events-none disabled:opacity-40";
  return (
    <div className="flex h-full flex-col overflow-y-auto overflow-x-hidden px-6 pb-5 *:shrink-0">
      <div className="flex items-baseline gap-2.5 whitespace-nowrap" aria-live="polite" aria-label={`Runway ${runwayLabel(shown)}`}>
        <span className={cn("tabular text-5xl font-medium leading-tight tracking-[-0.045em] text-fg transition-colors duration-300", low && "text-bad")}>
          {months !== null && months >= 0 && months <= CAP_MONTHS ? <Roll value={months} format={(n) => `${n.toFixed(1)} mo`} /> : runwayLabel(shown)}
        </span>
        <span className={cn("text-xs text-subtle transition-opacity duration-200", extra > 0 ? "opacity-100" : "opacity-0")} aria-hidden={extra === 0}>
          was {runwayLabel(m)}
        </span>
      </div>
      <div className="tabular mt-1 truncate text-sm text-muted">
        {money(cash)} cash · {burn + extra > 0 ? <><Roll value={burn + extra} format={(n) => money(n)} /> net burn / mo</> : "not burning cash"}
      </div>
      <div className="mt-0.5 truncate text-xs text-subtle" title={runwaySource(m)}>
        {runwaySource(m)}
      </div>
      <button
        onClick={() => navigate("/runway", { state: { hires, cost } })}
        title="Open the full runway page"
        className="-ml-1.5 mt-1 flex w-fit items-center gap-0.5 rounded-md px-1.5 py-0.5 text-sm text-muted transition-colors duration-150 hover:bg-base-3 hover:text-fg"
      >
        {untilText(tried, today)}
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </button>
      {/* The lighter part is what the planned hires cost. A full bar is two years. */}
      <div className="relative mt-5 h-1.5 overflow-hidden rounded-full bg-base-3" title="A full bar is 24 months">
        <div className="absolute inset-y-0 left-0 rounded-full bg-subtle opacity-40" style={{ width: `${share(m.runway_months)}%` }} />
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-[450ms] ease-[cubic-bezier(0.16,1,0.3,1)]", low ? "bg-bad" : "bg-fg")}
          style={{ width: `${share(months)}%` }}
        />
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4 text-sm text-muted">
        <button onClick={() => setHires(Math.max(0, hires - 1))} disabled={!hires} aria-label="Remove a planned hire" className={step}>
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="tabular min-w-14 whitespace-nowrap text-center">
          {hires} {hires === 1 ? "hire" : "hires"}
        </span>
        <button onClick={() => setHires(hires + 1)} aria-label="Add a planned hire" className={step}>
          <Plus className="h-3.5 w-3.5" />
        </button>
        <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap">
          at
          <input
            value={`$${cost.toLocaleString("en-US")}`}
            onChange={(e) => setCost(Number(e.target.value.replace(/\D/g, "").slice(0, 7)))}
            inputMode="numeric"
            aria-label="Monthly cost per hire"
            className="tabular h-7 w-[72px] rounded-md bg-base-3 px-2 text-right text-fg outline-none focus:ring-1 focus:ring-[rgb(var(--ring))]"
          />
          / mo
        </label>
      </div>
    </div>
  );
}

// ---- Inbox ----

export function InboxPanel() {
  const navigate = useNavigate();
  const all = useInbox();
  const [error, setError] = useState<Error | null>(null);
  const [problem, setProblem] = useState<Error | null>(null);
  const [synced, setSynced] = useState(false);
  useEffect(() => {
    // The stored list shows first. Fetching new mail can take a few seconds.
    void loadInbox().catch((e) => setError(e as Error));
    void syncInbox()
      .catch((e: Error) => setProblem(e))
      .finally(() => setSynced(true));
  }, []);
  if (error && !all) return <ErrorNote error={error} className="m-4" />;
  if (!all) return <Loading />;
  const emails = [...all.filter((e) => e.lane === "urgent"), ...all.filter((e) => e.lane === "reply")];
  // An empty list only means inbox zero when the mail could be fetched.
  if (emails.length === 0) {
    if (!synced) return <Loading />;
    if (problem instanceof ApiError && problem.code === "not_connected") return <SetUp to={settingsLink("gmail")} action="Connect Gmail">See who needs a reply here.</SetUp>;
    return <Empty>{problem?.message ?? "Inbox zero. Nothing needs a reply."}</Empty>;
  }
  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      {emails.map((e) => (
        <div key={e.id} className="group/mail relative rounded-xl transition-colors duration-150 focus-within:bg-base-3 hover:bg-base-3">
          <button onClick={() => navigate(`/inbox?id=${encodeURIComponent(e.id)}`)} onMouseEnter={() => warmEmail(e.id)} className="block w-full rounded-xl px-3 py-2.5 text-left">
            <span className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-fg">{e.from_name || e.from_email}</span>
              {e.lane === "urgent" && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent">
                  <span className="sr-only">Urgent</span>
                </span>
              )}
              <span className="ml-auto shrink-0 text-xs text-subtle">{timeAgo(e.received_at)}</span>
            </span>
            <span className="mt-0.5 block truncate text-sm text-subtle">{e.subject || e.summary}</span>
          </button>
          {looksLikeBug(e) && (
            <div className="px-3 pb-3">
              <FixButton email={e} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---- Meetings ----

const KIND_LABEL: Record<MeetingPrep["kind"], string> = {
  investor: "Investor",
  customer: "Customer",
  external: "External",
  internal: "Internal",
};

function Meeting({ m, aiOn, past }: { m: MeetingPrep; aiOn: boolean; past: boolean }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState<AIPrep | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const who = m.attendees.map((a) => a.name || a.email).join(", ");

  async function getBrief() {
    setBusy(true);
    setError(null);
    try {
      setBrief(await api.meetingBrief(m.id));
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("rounded-xl px-3 py-2 transition-colors duration-150", open ? "bg-base-3" : "hover:bg-base-3", past && !open && "[&_.text-fg]:text-subtle")}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-3 text-left">
        <span className="tabular w-[60px] shrink-0 whitespace-nowrap pt-px text-xs text-subtle">{clock(m.start)}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-fg">
            {m.title}
            {past && <span className="font-normal"> (over)</span>}
          </div>
          <div className="truncate text-xs text-subtle">
            {m.kind !== "internal" ? `${KIND_LABEL[m.kind]} · ` : ""}
            {who || "Just your team"}
          </div>
        </div>
      </button>
      {open && (
        <div className="mt-2 space-y-1.5 pl-[72px] text-xs leading-relaxed text-muted">
          {m.points.length === 0 && <p>Nothing to prep.</p>}
          {m.points.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {m.context.emails.slice(0, 1).map((e) => (
            <button
              key={e.id}
              onClick={() => navigate(`/inbox?id=${encodeURIComponent(e.id)}`)}
              className="text-fg underline underline-offset-4"
            >
              Open their last email
            </button>
          ))}
          {brief && (
            <div className="space-y-1 pt-1 text-fg">
              <p>{brief.headline}</p>
              <ul className="list-disc space-y-0.5 pl-4 text-muted">
                {brief.talking_points.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
              {brief.watch_out && <p className="text-muted">Careful: {brief.watch_out}</p>}
            </div>
          )}
          {aiOn && !brief && m.kind !== "internal" && (
            <div className="pt-1">
              <Button variant="secondary" onClick={getBrief} loading={busy}>
                Brief me
              </Button>
            </div>
          )}
          <ErrorNote error={error} />
          {m.link && (
            <button onClick={() => void openExternal(m.link!)} className="block text-subtle underline underline-offset-4">
              Join or open event
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function MeetingsPanel() {
  const { me } = useApp();
  const data = useAsync("meetings", () => api.meetingsToday());
  if (data.error) return <ErrorNote error={data.error} className="m-4" />;
  if (!data.data) return <Loading />;
  if (!data.data.connected) return <SetUp to={settingsLink("calendar")} action="Connect Google Calendar">See today's meetings here, with who you're meeting and what to know.</SetUp>;
  const events = data.data.events;
  if (events.length === 0) return <Empty>No meetings today.</Empty>;
  const now = Date.now();
  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      {events.map((m) => (
        <Meeting key={m.id} m={m} aiOn={!!me?.server?.ai_enabled} past={new Date(m.end || m.start).getTime() < now} />
      ))}
    </div>
  );
}

// ---- Systems ----

export function SystemsPanel() {
  const navigate = useNavigate();
  const systems = useAsync("systems", () => api.systems());
  const d = systems.data;
  if (systems.error) return <ErrorNote error={systems.error} className="m-4" />;
  if (!d) return <Loading />;
  if (d.monitors.length === 0)
    return <SetUp to="/systems" action="Add a website to watch">Hear about it when your site goes down.</SetUp>;
  const open = d.incidents.filter((i) => !i.resolved_at);
  return (
    <div className="h-full overflow-y-auto px-6 pb-5">
      <div className="-mx-3">
        {d.monitors.map((m) => (
          <button key={m.id} onClick={() => navigate("/systems")} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-left transition-colors duration-150 hover:bg-base-3">
            <StatusDot status={m.status} />
            <span className="flex-1 truncate text-sm text-fg">{m.name}</span>
            <span className="tabular text-xs text-subtle">
              {[m.uptime_24h !== null && `${m.uptime_24h}%`, m.latency_ms !== null && `${m.latency_ms}ms`].filter(Boolean).join(" · ")}
            </span>
          </button>
        ))}
      </div>
      {open.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-base pt-3">
          {open.map((i) => (
            <button
              key={i.id}
              onClick={() => navigate(`/systems?incident=${i.id}`)}
              className="-mx-3 block w-[calc(100%+1.5rem)] rounded-xl px-3 py-1.5 text-left text-xs text-muted transition-colors duration-150 hover:bg-base-3 hover:text-fg"
            >
              <span className="font-medium text-bad">{i.monitor} is down</span>{" "}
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
  const activity = useAsync("github", () => api.githubActivity(7));
  if (activity.error) {
    if ((activity.error as { status?: number }).status === 409) return <SetUp to={settingsLink("github")} action="Connect GitHub">See what shipped this week here.</SetUp>;
    return <ErrorNote error={activity.error} className="m-4" />;
  }
  if (!activity.data) return <Loading />;
  const prs = activity.data.repos
    .flatMap((r) => r.merged_pull_requests.map((p) => ({ ...p, repo: r.repo })))
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
  const commits = activity.data.repos.flatMap((r) => r.commits.map((c) => ({ ...c, repo: r.repo })));
  if (prs.length === 0 && commits.length === 0) return <Empty>Nothing shipped in the last 7 days.</Empty>;
  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      <div className="px-3 pb-1 text-sm text-subtle">{prs.length} merged this week</div>
      {prs.map((p) => (
        <button
          key={`${p.repo}#${p.number}`}
          onClick={() => void openExternal(p.url)}
          className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition-colors duration-150 hover:bg-base-3"
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-fg">{p.title}</div>
            <div className="text-2xs text-subtle">
              #{p.number} · {p.repo} · {timeAgo(p.merged_at)}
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
  const updates = useAsync("updates", () => api.updates());
  if (updates.error) return <ErrorNote error={updates.error} className="m-4" />;
  if (!updates.data) return <Loading />;
  const latest = updates.data.updates[0];
  const lastSent = updates.data.updates.find((u) => u.status === "sent");
  return (
    <div className="flex h-full flex-col justify-between px-6 pb-5">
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
          <span className="text-sm">Not sent yet. It's written from your real numbers.</span>
        )}
      </div>
      <Button
        variant="secondary"
        className="mt-3 self-start"
        onClick={() => navigate(latest?.status === "draft" ? "/updates" : "/updates?new=1")}
      >
        {latest?.status === "draft" ? "Review draft" : "Draft this month's update"}
      </Button>
    </div>
  );
}

// ---- Ask ----

export function AskPanel() {
  const { ask, me } = useApp();
  const [q, setQ] = useState("");
  const aiOff = me?.server && !me.server.ai_enabled;
  return (
    <div className="flex h-full flex-col px-6 pb-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask(q);
          setQ("");
        }}
        className="flex items-center gap-2 rounded-lg bg-base px-3 py-2"
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask anything about the business"
          className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
        <kbd className="rounded border border-base px-1.5 text-2xs text-subtle">{modKey}K</kbd>
      </form>
      <div className="mt-2 flex min-h-0 flex-wrap gap-1.5 overflow-hidden">
        {roleDef(roleOf(me)).questions.slice(0, 3).map((s) => (
          <button key={s} onClick={() => void ask(s)} className="rounded-full border border-base px-2.5 py-1 text-xs text-muted hover:text-fg">
            {s}
          </button>
        ))}
      </div>
      {aiOff && <div className="mt-auto pt-2 text-2xs text-subtle"><AiKeyNote what="Answers" /></div>}
    </div>
  );
}
