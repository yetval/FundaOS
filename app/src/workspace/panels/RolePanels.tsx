import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppMark } from "../../components/AppPicker";
import { TIERS } from "../../components/AiModels";
import { Button, ErrorNote, smallFieldClass } from "../../components/ui";
import { issueLike } from "../../lib/day";
import { assigned } from "../../lib/promises";
import { api, ApiError, type AiState, type Raise } from "../../lib/api";
import { useApp } from "../../lib/app";
import * as cache from "../../lib/cache";
import { downFrom, useSystemsNow } from "../../lib/down";
import { useMailRead } from "../../lib/mailRead";
import { settingsLink } from "../../lib/settings";
import { useAsync } from "../../lib/useAsync";
import CardError from "./CardError";
import { Loading, SetUp } from "./shared";
import { editable, LIMITS, parseAmount } from "../../lib/amount";
import { cn, money, openExternal, timeAgo } from "../../lib/utils";
import Reading from "../../components/Reading";
import { compact, count } from "../../lib/format";

/* The panels that belong to a role: issues and AI tokens for the engineer, leads and the raise for go-to-market. */

const row = "press-fill row-hover flex w-full items-start gap-3 rounded-[10px] px-3 py-2 text-left transition-colors";
const heading = "px-3 pb-1 pt-3 text-xs text-subtle first:pt-0";

// ---- Issues ----

export function IssuesPanel() {
  const navigate = useNavigate();
  const issues = useAsync("issues", () => api.issues());
  const systems = useSystemsNow();
  const d = issues.data;
  if (issues.error) return <CardError error={issues.error} retry={() => void issues.reload()} />;
  if (!d) return <Loading />;
  const { github } = d;
  const down = downFrom(systems) ?? d.down;
  if (!github.connected && !down.length && !d.reports.length)
    return (
      <SetUp to={settingsLink("github")} action="Link GitHub">
        GitHub issues, sites that are down and bugs customers report.
      </SetUp>
    );
  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      {down.map((i) => (
        <button key={i.id} onClick={() => navigate(`/systems?incident=${i.id}`)} className={row}>
          <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-bad" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-bad">{i.name} is down</span>
            <span className="block truncate text-xs text-subtle">
              Since {timeAgo(i.since)}
              {i.cause && ` · ${i.cause}`}
            </span>
          </span>
        </button>
      ))}
      {d.reports.length > 0 && <div className={heading}>Reported by customers</div>}
      {d.reports.map((r) => {
        const same = issueLike(r.subject, github.issues);
        return (
          <button key={r.email_id} title={r.subject || undefined} onClick={() => navigate(`/inbox?id=${encodeURIComponent(r.email_id)}`)} className={row}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{r.subject || "No subject"}</span>
              <span className="block truncate text-xs text-subtle">
                {r.from} · {timeAgo(r.at)}
                {same && ` · #${same.number}, ${assigned(same, github.you)}`}
              </span>
            </span>
          </button>
        );
      })}
      <div className={heading}>{github.connected ? `GitHub${github.issues.length ? ", newest first" : ""}` : "GitHub isn't linked"}</div>
      <CardError error={github.error} retry={() => void issues.reload()} className="mx-3 mb-2" />
      {!github.connected && (
        <Button className="mx-3 mt-1" onClick={() => navigate(settingsLink("github"))}>
          Link GitHub
        </Button>
      )}
      {github.connected && !github.error && !github.issues.length && <p className="px-3 text-sm text-subtle">No open issues.</p>}
      {github.issues.slice(0, 20).map((i) => (
        <button key={`${i.repo}#${i.number}`} title={[i.title, i.labels.join(", ")].filter(Boolean).join("\n")} onClick={() => void openExternal(i.url)} className={row}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-fg">{i.title}</span>
            <span className="block truncate text-xs text-subtle">
              #{i.number} · {timeAgo(i.created_at)} · {assigned(i, github.you)}
              {i.labels.length > 0 && ` · ${i.labels.join(", ")}`}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ---- AI tokens ----

/** Never "0%" for a little, or "100%" for almost all. */
const atLeast1 = (percent: number) => (percent > 0 && percent < 1 ? 1 : percent < 100 ? Math.min(99, Math.round(percent)) : Math.round(percent));

/** A bar that says what its filled part is. On one card that is what's left, on another what's in. */
function Meter({ filled, label, bad, className }: { filled: number; label: string; bad?: boolean; className?: string }) {
  return (
    <div className={cn("flex shrink-0 items-center gap-3", className)}>
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-base-3">
        <div className={cn("h-full rounded-full", bad ? "bg-bad" : "bg-fg")} style={{ width: `${filled}%` }} />
      </div>
      <span className={cn("tabular text-xs", bad ? "text-bad" : "text-subtle")}>{label}</span>
    </div>
  );
}

export const tokens = compact;

/** What is left of the month's budget, and who used the rest. */
export function TokenUsage({ state, change }: { state: AiState; change: (work: () => Promise<AiState>) => Promise<AiState> }) {
  const { usage } = state;
  const { me } = useApp();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const share = usage.budget ? Math.min(100, (usage.used / usage.budget) * 100) : 0;
  const over = usage.budget !== null && usage.month_end_estimate > usage.budget;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const budget = parseAmount(text, "The budget", LIMITS.tokens);
      if (budget !== null && budget < 1000) throw new Error("The budget should be at least 1,000 tokens.");
      await change(() => api.changeAi({ monthly_budget: budget }));
      setEditing(false);
    } catch (err) {
      setError(err as Error);
    }
  }

  return (
    <div className="px-6">
      <div className="tabular text-3xl font-medium tracking-[-0.03em] text-fg">{tokens(usage.left ?? usage.used)}</div>
      <div className="text-sm text-muted">
        {me?.server?.demo_mode && "Sample: "}
        {usage.left === null ? "tokens used this month" : `tokens left, ${usage.days_left} ${usage.days_left === 1 ? "day" : "days"} to go`}
      </div>
      {usage.budget !== null && (
        <Meter filled={share >= 100 ? 100 : 100 - share} label={share >= 100 ? "Nothing left" : `${atLeast1(100 - share)}% left`} bad={share >= 100} className="mt-4" />
      )}
      <div className="tabular mt-2 text-xs text-subtle">
        {usage.budget !== null && (
          <div>
            {tokens(usage.used)} of {tokens(usage.budget)} used.
          </div>
        )}
        {usage.used > 0 && (
          <div className={cn(over && "text-bad")}>
            At this pace, {tokens(usage.month_end_estimate)} by the end of the month{over ? ", over budget" : ""}.
          </div>
        )}
      </div>
      {editing ? (
        <form onSubmit={save} className="mt-3 flex items-center gap-2" onKeyDown={(e) => e.key === "Escape" && setEditing(false)}>
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="10M"
            aria-label="Tokens for a month"
            className={cn(smallFieldClass, "w-28")}
          />
          <Button size="sm" type="submit">
            Save
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <button
          onClick={() => {
            setText(editable(usage.budget));
            setEditing(true);
          }}
          className="hit mt-2 text-xs text-muted underline underline-offset-4 hover:text-fg"
        >
          {usage.budget === null ? "Set a monthly budget" : "Change the budget"}
        </button>
      )}
      {editing && <Reading text={text} sign="" />}
      <ErrorNote error={error} className="mt-2" />
      {usage.by_model.length > 0 && (
        <ul className="mt-5 space-y-3">
          {usage.by_model.map((m) => {
            const all = m.input + m.output;
            const company = state.providers.find((p) => p.id === m.provider);
            return (
              <li key={`${m.tier}-${m.provider}-${m.model}`} className="flex items-center gap-3 text-xs">
                {company && <AppMark app={company} className="h-6 w-6 rounded-md" />}
                <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-3">
                  <span title={m.model} className="truncate text-fg">
                    {m.model}
                  </span>
                  <span className="tabular shrink-0 text-muted">{tokens(all)}</span>
                </div>
                <div className="text-subtle">
                  {TIERS.find((t) => t.id === m.tier)?.short} · {count(m.calls)} {m.calls === 1 ? "call" : "calls"}
                </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-2xs text-subtle">Only counts FundaOS, not Claude Code or Codex in a terminal.</p>
    </div>
  );
}

export function AiUsagePanel() {
  const navigate = useNavigate();
  const ai = useAsync("ai", () => api.ai());
  if (ai.error) return <CardError error={ai.error} retry={() => void ai.reload()} />;
  if (!ai.data) return <Loading />;
  if (!ai.data.usage.used && !ai.data.providers.some((p) => p.key))
    return (
      <SetUp to={settingsLink("ai")} action="Choose AI models">
        Tokens used this month, by model.
      </SetUp>
    );
  return (
    <div className="h-full overflow-y-auto pb-5">
      <TokenUsage
        state={ai.data}
        change={async (work) => {
          const next = await work();
          ai.setData(next);
          return next;
        }}
      />
      <Button variant="ghost" className="ml-3 mt-2" onClick={() => navigate("/models")}>
        Choose models
      </Button>
    </div>
  );
}

// ---- Leads ----

export function LeadsPanel() {
  const navigate = useNavigate();
  const leads = useAsync("leads", () => api.leads());
  const mailRead = useMailRead();
  if (leads.error) return <CardError error={leads.error} retry={() => void leads.reload()} />;
  if (!leads.data) return <Loading />;
  const list = leads.data.leads;
  if (!list.length && !leads.data.mail)
    return (
      <SetUp to={settingsLink("gmail")} action="Link Gmail">
        People who ask about price, a demo or a trial.
      </SetUp>
    );
  if (!list.length && !mailRead) return <Loading />;
  if (!list.length)
    return <p className="px-6 text-sm leading-relaxed text-subtle">Nobody has asked about price, a demo or a trial in the last 45 days.</p>;
  const waiting = list.filter((l) => l.waiting).length;
  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      <div className={heading}>{waiting ? `${waiting} waiting for an answer` : "All answered"}</div>
      {list.map((l) => (
        <button key={l.email_id} title={`${l.subject}\nAsks about ${l.wants.join(", ").toLowerCase()}`} onClick={() => navigate(`/inbox?id=${encodeURIComponent(l.email_id)}`)} className={cn(row, !l.waiting && "opacity-60")}>
          <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", !l.waiting ? "bg-transparent" : "bg-accent")} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-medium text-fg">{l.name}</span>
              <span className="shrink-0 text-xs text-subtle">{timeAgo(l.at)}</span>
            </span>
            <span className="block truncate text-xs text-subtle">{l.subject}</span>
            <span className="block truncate text-xs text-subtle">
              Asks about {l.wants.join(", ").toLowerCase()}
              {l.plan && ` · ${l.plan}`}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ---- Raising ----

/** The raise, read from the mail again when that was a while ago. The last reading stays on screen meanwhile. */
export function useRaise() {
  const raise = useAsync("raise", () => api.raise());
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState<Error | null>(null);
  const asked = useRef(false);
  const { setData } = raise;

  async function scan() {
    setScanning(true);
    setProblem(null);
    try {
      // Three tabs and a card use this. Opened one after the other, they wait for the same reading.
      setData(await cache.load("raise-scan", () => api.scanRaise()));
    } catch (e) {
      setProblem(e as Error);
    } finally {
      setScanning(false);
    }
  }

  const stale = raise.data?.stale;
  useEffect(() => {
    if (!stale || asked.current) return;
    asked.current = true;
    void scan();
  }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps

  const noMail = problem instanceof ApiError && problem.code === "not_connected";
  return { data: raise.data, setData, error: raise.error, reload: raise.reload, scan, scanning, problem: noMail ? null : problem, noMail };
}

export const openInvestors = (r: Raise) => r.investors.filter((i) => i.stage !== "passed");

export function RaisePanel() {
  const navigate = useNavigate();
  const { data, error, reload, scan, scanning, problem, noMail } = useRaise();
  if (error) return <CardError error={error} retry={() => void reload()} />;
  if (!data) return <Loading />;
  const list = openInvestors(data);
  if (!list.length && noMail)
    return (
      <SetUp to={settingsLink("gmail")} action="Link Gmail">
        Your round and likely investors, read from your email.
      </SetUp>
    );
  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 pb-5">
      <button onClick={() => navigate("/raise")} className="-mx-3 rounded-xl px-3 py-1 text-left transition-colors duration-150 hover:bg-base-3">
        <span className="block text-2xl font-medium tracking-[-0.03em] text-fg">{data.round.value ?? "No round yet"}</span>
        <span className="tabular block text-sm text-muted">
          {data.target.value ? `${money(data.committed)} of ${money(data.target.value)}` : data.committed ? `${money(data.committed)} committed` : "No target yet"}
        </span>
      </button>
      {data.target.value !== null && data.target.value > 0 && (
        <Meter filled={Math.min(100, (data.committed / data.target.value) * 100)} label={`${atLeast1((data.committed / data.target.value) * 100)}% committed`} className="mt-3" />
      )}
      <CardError error={problem} retry={() => void scan()} className="mx-0 mb-0 mt-3" />
      <div className="mt-4 text-xs text-subtle">{scanning ? "Reading your investor emails…" : list.length ? "Most likely first" : "No investors found in your email yet."}</div>
      <ul className="mt-1">
        {list.slice(0, 8).map((i) => (
          <li key={i.email} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
            <span title={[i.name || i.email, i.firm].filter(Boolean).join(" · ")} className="min-w-0 truncate text-fg">
              {i.name || i.email}
              {i.firm && <span className="text-subtle"> · {i.firm}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted">{i.likelihood}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
