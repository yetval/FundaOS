import { ChevronRight, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import AmountField from "../../components/AmountField";
import CashLine from "../../components/CashLine";
import FixButton from "../../components/inbox/FixButton";
import Roll from "../../components/Roll";
import { Pair, Pairs } from "../../components/rows";
import { Button, ErrorNote, StatusDot, TextButton } from "../../components/ui";
import { api, ApiError, isOffline, type AIPrep, type Brief, type EmailSummary, type HomePromise, type MeetingPrep, type Metrics, type Monitor } from "../../lib/api";
import { useApp } from "../../lib/app";
import * as cache from "../../lib/cache";
import { looksLikeBug, planDay } from "../../lib/day";
import { loadInbox, syncInbox, useInbox, warmEmail } from "../../lib/inbox";
import { relinkPart } from "../../lib/relink";
import { CAP_MONTHS, EMPTY_PLAN, forecast, forecastText, HIRE_COST, hiresToAdd, MAX_HIRES, MAX_MONTHLY, monthKey, monthsText, planLabel, planText, round1, runwaySource, startingPoint, untilText } from "../../lib/runway";
import { roleDef, roleOf } from "../roles";
import { loadPromises, usePromises } from "../../lib/promiseStore";
import { nameOf, promisedRows } from "../../lib/promises";
import { useOutgoing } from "../../lib/sending";
import { settingsLink } from "../../lib/settings";
import { partsLeft, standing, unfilled } from "../../lib/updates";
import { stateOf } from "../../lib/whatWent";
import { downFirst, notCheckedSince, statusNow, uptimeText } from "../../lib/uptime";
import { useAsync } from "../../lib/useAsync";
import { clock, cn, modKey, money, openExternal, timeAgo } from "../../lib/utils";
import { useReconnect } from "../../lib/online";
import { loadPlan } from "../../lib/runwayPlan";
import { useFixesSeen, watchFixes } from "../fixes";
import { useOnBoard } from "../onBoard";
import CardError from "./CardError";
import { Fact, line, list, Loading, NARROW, Nothing, page, row, SetUp, TILES, useSize } from "./shared";
import { count, latency, monthName, tenths } from "../../lib/format";
import { aroundNow } from "../../lib/meetings";

// ---- Revenue ----

/** The unit after a big number, small enough that the number is what is read. */
const Unit = ({ children }: { children: React.ReactNode }) => <span className="text-base tracking-normal"> {children}</span>;
/** What a word is about, beside it when there is room. */
const Aside = ({ children, about }: { children: string; about: string }) => <span title={`${children}, ${about}`} className="flex h-5 flex-wrap items-baseline gap-x-1 overflow-hidden"><span className="whitespace-nowrap">{children}</span> <span className="whitespace-nowrap text-xs text-subtle">· {about}</span></span>;
const big = "tabular text-2xl font-medium tracking-[-0.03em]";

function Figure({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub: string; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs text-subtle">{label}</div>
      <div className={cn(big, "mt-1 whitespace-nowrap", tone === "bad" ? "text-bad" : "text-fg")}>{value}</div>
      <div title={sub} className="mt-0.5 truncate text-xs text-subtle">{sub}</div>
    </div>
  );
}

function runwayLabel(m: Metrics): string {
  if (m.runway_months !== null) return monthsText(m.runway_months);
  if ((m.cash_on_hand ?? 0) < 0) return monthsText(0); // overdrawn, as on the runway page
  const start = startingPoint(m);
  return start ? forecastText(forecast(start, EMPTY_PLAN, new Date())) : "—"; // it may never run out, and the runway page says why
}

export function MetricsPanel() {
  const navigate = useNavigate();
  const metrics = useAsync("metrics", () => api.metrics());
  const m = metrics.data;
  const runwayShown = useOnBoard().has("runway");
  const [measured, width] = useSize();
  if (metrics.error) return <CardError error={metrics.error} retry={() => void metrics.reload()} />;
  if (!m) return <Loading />;
  if (!m.connected) return <SetUp to={settingsLink("stripe")} action="Link Stripe">MRR, new customers and churn.</SetUp>;
  const change = m.mrr_change_pct;
  const moved = change === null || change === undefined ? null : `${change >= 0 ? "+" : ""}${change}% this week`;
  const [months, unit] = runwayLabel(m).split(" month");
  const runway = unit === undefined ? months : <>{months}<Unit>month{unit}</Unit></>;
  const burn = m.net_burn && m.net_burn > 0 ? `${money(m.net_burn)} net burn` : m.note ?? "";
  const short = m.runway_months !== null && m.runway_months < 9;
  // Dashes would look like a company without revenue.
  if (m.error)
    return (
      <div className="h-full overflow-y-auto pb-5">
        <CardError error={m.error} retry={() => void metrics.reload()} />
        {!runwayShown && (
          <div className="px-6">
            <Figure label="Runway" value={runway} sub={burn} tone={short ? "bad" : undefined} />
          </div>
        )}
      </div>
    );
  const joined = m.new_customers_30d == null ? "—" : count(m.new_customers_30d);
  const left = m.churned_30d == null ? "—" : count(m.churned_30d);
  const lost = m.churned_mrr_30d ? `${money(m.churned_mrr_30d, m.currency)} MRR lost` : null;
  const many = (m.churned_30d ?? 0) > 3;
  const wide = width >= TILES;
  return (
    <div ref={measured} className={page}>
      {wide ? (
        // The same columns as Your numbers has with as many of them.
        <div className="grid auto-cols-fr grid-flow-col gap-4">
          <Figure label="MRR" value={money(m.mrr, m.currency)} sub={moved ?? "Nothing from last week yet"} />
          <Figure label="New customers" value={joined} sub="last 30 days" />
          <Figure label="Churn" value={left} sub={lost ?? "last 30 days"} tone={many ? "bad" : undefined} />
          {!runwayShown && <Figure label="Runway" value={runway} sub={burn} tone={short ? "bad" : undefined} />}
        </div>
      ) : (
        <>
          {!runwayShown && moved && <Fact inset="px-0">{moved}</Fact>}
          <div className={cn(big, "text-fg")}>
            {money(m.mrr, m.currency)}
            <Unit>MRR</Unit>
          </div>
          {runwayShown && <div className="text-xs text-subtle">{moved ?? "Nothing from last week yet"}</div>}
          <div className="h-2" />
          <Pairs>
            <Pair label={<Aside about="last 30 days">New customers</Aside>}>{joined}</Pair>
            <Pair label={<Aside about={lost ?? "last 30 days"}>Churn</Aside>}>
              <span className={cn(many && "text-bad")}>{left}</span>
            </Pair>
            {!runwayShown && (
              <Pair label="Runway">
                <button onClick={() => navigate("/runway")} title={burn || undefined} className={cn("hit", short && "text-bad")}>{runwayLabel(m)}</button>
              </Pair>
            )}
          </Pairs>
        </>
      )}
      {m.mrr_notes?.map((note) => (
        <p key={note} className="mt-3 text-xs text-subtle">
          {note}
        </p>
      ))}
    </div>
  );
}

// ---- Runway ----

export function RunwayPanel() {
  const navigate = useNavigate();
  const { me } = useApp();
  const metrics = useAsync("metrics", () => api.metrics());
  const plan = useAsync("runway-plan", loadPlan).data;
  const [hires, setHires] = useState(0);
  const [cost, setCost] = useState(HIRE_COST);
  const [costError, setCostError] = useState<string | null>(null);
  const m = metrics.data;
  if (metrics.error) return <CardError error={metrics.error} retry={() => void metrics.reload()} />;
  if (!m) return <Loading />;
  const now = startingPoint(m);
  if (!now) return <SetUp to={settingsLink("company")} action="Add cash and expenses">Two numbers show how long your cash lasts.</SetUp>;
  // "What if we hire", starting today. The runway page keeps a full plan.
  const { cash, burn } = now;
  const extra = hires * cost;
  const today = new Date();
  const tried = forecast(now, extra > 0 ? { ...EMPTY_PLAN, hires: [{ id: "tried", name: "", start: monthKey(today), monthly: extra }] } : EMPTY_PLAN, today);
  const shown = { ...m, net_burn: burn + extra, runway_months: extra > 0 ? (tried.months === null ? null : round1(tried.months)) : m.runway_months };
  const months = shown.runway_months;
  const low = months !== null && months < 9;
  // The saved plan, with the hires being tried as the Runway page would add them.
  const planned = plan && planText(plan, now, today) && forecast(now, { ...plan, hires: [...plan.hires, ...Array.from({ length: hiresToAdd(plan, { hires, cost }, today) }, (_, i) => ({ id: `tried-${i}`, name: "", start: monthKey(today), monthly: cost }))] }, today);
  const source = runwaySource(m, me?.server?.demo_mode);
  const relink = relinkPart(m.bank_error);
  const typed = m.cash_source === "manual" && !m.bank_error;
  // Bank data is a word or two. Anything else is a sentence, or has something to do beside it.
  const plain = m.cash_source === "mercury" && !relink;
  const step = "press-icon flex h-7 w-7 items-center justify-center rounded-lg bg-base-3 text-fg transition-[background-color,opacity,scale] hover:bg-base-4 disabled:pointer-events-none disabled:opacity-40";
  return (
    <div className={cn(page, "flex flex-col *:shrink-0")}>
      {plain && <Fact inset="px-0">{source}</Fact>}
      <div className="flex items-baseline gap-2.5 whitespace-nowrap" aria-live="polite" aria-label={`Runway ${extra > 0 ? forecastText(tried) : runwayLabel(shown)}`}>
        <span className={cn("tabular text-3xl font-medium tracking-[-0.03em] text-fg transition-colors duration-300", low && "text-bad")}>
          {months !== null && months >= 0 && months <= CAP_MONTHS ? <><Roll value={months} format={tenths} /> <span className="text-lg tracking-normal">{months === 1 ? "month" : "months"}</span></> : extra > 0 ? forecastText(tried) : runwayLabel(shown)}
        </span>
        <span className={cn("text-xs text-subtle transition-opacity duration-200", extra > 0 ? "opacity-100" : "opacity-0")} aria-hidden={extra === 0}>
          was {runwayLabel(m)}
        </span>
      </div>
      <button
        onClick={() => navigate("/runway", { state: { hires, cost } })}
        title="Open Runway"
        className="press-fill -mx-1.5 -my-0.5 flex h-7 w-fit max-w-[calc(100%+12px)] flex-wrap content-start gap-x-0.5 overflow-hidden rounded-lg px-1.5 text-left text-sm/7 text-muted transition-colors hover:bg-base-3 hover:text-fg"
      >
        <span className="truncate">{untilText(tried, today)}</span>
        {/* Goes to a second line, out of sight, when there is no room beside the words. */}
        <ChevronRight className="my-[7px] h-3.5 w-3.5" aria-hidden />
      </button>
      <div className="tabular mb-4 text-xs text-subtle">{planned && `${planLabel(plan, today, now)}: ${forecastText(planned)}`}</div>
      <CashLine base={forecast(now, EMPTY_PLAN, today)} tried={extra > 0 ? tried : null} today={today} low={low} />
      <div className="tabular mt-4 flex flex-wrap gap-x-1 text-sm tracking-[-0.01em] text-muted">
        <span className="whitespace-nowrap">{money(cash)} cash ·</span>
        <span className="whitespace-nowrap">{burn + extra > 0 ? <><Roll value={burn + extra} format={(n) => money(n)} /> net burn / mo</> : "not burning cash"}</span>
      </div>
      {!plain && (
        <div className="mt-0.5 flex gap-2 text-xs text-subtle">
          <span className="truncate" title={source}>
            {source}
          </span>
          {relink && <TextButton className="shrink-0" onClick={() => navigate(settingsLink("mercury"))}>Link again</TextButton>}
          {typed && <TextButton className="shrink-0" onClick={() => navigate(settingsLink("company"))}>Update</TextButton>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm text-muted">
        <button onClick={() => setHires(Math.max(0, hires - 1))} disabled={!hires} aria-label="Remove a planned hire" className={step}>
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="tabular min-w-11 whitespace-nowrap text-center">
          {hires} {hires === 1 ? "hire" : "hires"}
        </span>
        <button onClick={() => setHires(hires + 1)} disabled={hires >= MAX_HIRES} aria-label="Add a planned hire" className={step}>
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="ml-auto flex items-center gap-1 whitespace-nowrap">
          at
          <AmountField value={cost} onChange={setCost} label="Monthly cost per hire" max={MAX_MONTHLY} live onError={setCostError} className="min-w-[72px]" />
          / mo
        </span>
      </div>
      {costError ? (
        <p role="alert" className="mt-2 text-xs text-bad">
          {costError}
        </p>
      ) : (
        hires >= MAX_HIRES && <p className="mt-2 text-xs text-subtle">{MAX_HIRES} hires is the most.</p>
      )}
    </div>
  );
}

// ---- Inbox ----

const briefChanged = (fn: () => void) => cache.subscribe("brief", fn);

/** The emails today's brief lists as decisions. The card is on the same board, so they'd be there twice. */
function inBriefToday(brief: Brief | null, emails: EmailSummary[], promises: HomePromise[]): Set<string> {
  const now = new Date();
  if (!brief || new Date(brief.created_at).toDateString() !== now.toDateString()) return new Set();
  const { decisions } = planDay(brief, { emails, meetings: [], metrics: null, investors: [], now, promises });
  return new Set([...decisions.flatMap((d) => (d.email ? [d.email.id] : [])), ...promises.flatMap((p) => p.email_ids)]);
}

export function InboxPanel() {
  const navigate = useNavigate();
  const withBrief = useOnBoard().has("brief");
  // Read and not asked for: the brief's own card does that.
  const brief = useSyncExternalStore(briefChanged, () => cache.peek<Brief>("brief"));
  const all = useInbox();
  const promises = usePromises() ?? [];
  const promised = promisedRows(promises, useOutgoing(), useFixesSeen()).filter((p) => !p.promise?.told_at);
  const [error, setError] = useState<Error | null>(null);
  const [problem, setProblem] = useState<Error | null>(null);
  const [synced, setSynced] = useState(false);
  const [measured, width] = useSize();
  const fetchMail = useCallback(() => {
    // The stored list shows first. Fetching new mail can take a few seconds.
    void loadInbox().catch((e) => setError(e as Error));
    void syncInbox()
      .then(() => setProblem(null), (e: Error) => setProblem(e))
      .finally(() => setSynced(true));
    void loadPromises().catch(() => undefined);
  }, []);
  useEffect(() => {
    fetchMail();
    watchFixes();
  }, [fetchMail]);
  useReconnect(fetchMail);
  const tryAgain = () => {
    setError(null);
    fetchMail();
  };
  if (error && !all) return <CardError error={error} retry={tryAgain} />;
  if (!all) return <Loading />;
  // Without the brief on the board, the customers who wait on a fix are here.
  const waiting = withBrief ? [] : promised;
  const theirs = new Set(waiting.flatMap((p) => p.promise?.email_ids ?? []));
  const emails = [...all.filter((e) => e.lane === "urgent"), ...all.filter((e) => e.lane === "reply")].filter((e) => !theirs.has(e.id));
  // An empty list only means inbox zero when the mail could be fetched.
  if (emails.length === 0 && waiting.length === 0) {
    if (!synced) return <Loading />;
    if (problem instanceof ApiError && problem.code === "not_connected") return <SetUp to={settingsLink("gmail")} action="Link Gmail">Who needs a reply, urgent first.</SetUp>;
    return problem ? <CardError error={problem} retry={tryAgain} /> : <Nothing>{promised.length ? "Nobody else is waiting for a reply." : "Nothing needs a reply."}</Nothing>;
  }
  const told = withBrief ? inBriefToday(brief, all, promises) : new Set<string>();
  const urgentTold = emails.filter((e) => e.lane === "urgent" && told.has(e.id)).length;
  const listed = emails.filter((e) => !(e.lane === "urgent" && told.has(e.id)));
  return (
    <div ref={measured} className={list}>
      {/* What is shown is from the last time the mail could be read. */}
      {problem && !isOffline(problem) && !(problem instanceof ApiError && problem.code === "not_connected") && <CardError error={problem} retry={tryAgain} className="mx-3 mb-2" />}
      {urgentTold > 0 && (
        <Fact>
          <span title={`${urgentTold} urgent ${urgentTold === 1 ? "email is" : "emails are"} in your brief`}>{urgentTold} in your brief</span>
        </Fact>
      )}
      {listed.length === 0 && waiting.length === 0 && <p className="px-3 pt-1 text-sm text-subtle">Nobody else is waiting for a reply.</p>}
      {waiting.map(({ key, email, stage }) => {
        const to = `/inbox?id=${encodeURIComponent(email.id)}`;
        return (
          <button key={key} onClick={() => navigate(stage.step === "tell" ? `${to}&reply=1` : to)} onMouseEnter={() => warmEmail(email.id)} title={email.subject ?? undefined} className={row}>
            <span className="flex items-center gap-2">
              <span dir="auto" className="truncate text-sm font-medium text-fg">{nameOf(email)}</span>
              <span className="ml-auto shrink-0 text-xs text-muted">{stage.words}</span>
            </span>
            <span dir="auto" className="block truncate text-xs text-subtle">{email.subject}</span>
          </button>
        );
      })}
      {listed.map((e) => (
        <div key={e.id} className="row-hover flex items-center gap-2 rounded-[10px] pr-3 transition-colors">
          <button onClick={() => navigate(`/inbox?id=${encodeURIComponent(e.id)}`)} onMouseEnter={() => warmEmail(e.id)} title={e.subject ?? undefined} className="min-w-0 flex-1 rounded-[10px] py-[7px] pl-3 text-left -outline-offset-2">
            <span className="flex items-center gap-2">
              <span dir="auto" className="truncate text-sm font-medium text-fg">{e.from_name || e.from_email}</span>
              {e.lane === "urgent" && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent">
                  <span className="sr-only">Urgent</span>
                </span>
              )}
              <span className="ml-auto shrink-0 text-xs text-subtle">{timeAgo(e.received_at)}</span>
            </span>
            <span dir="auto" className="block truncate text-xs text-subtle">{e.subject || e.summary}</span>
          </button>
          {!withBrief && width >= NARROW && looksLikeBug(e) && <FixButton email={e} />}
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

/** `alone`: the only one left today, so there is room for its prep before it is opened. */
function Meeting({ m, aiOn, past, alone, narrow }: { m: MeetingPrep; aiOn: boolean; past: boolean; alone?: boolean; narrow?: boolean }) {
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
    <div className={cn("rounded-[10px] px-3 py-[7px] transition-colors", open ? "bg-base-3" : "row-hover", past && !open && "[&_.text-fg]:text-subtle")}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-3 text-left">
        {!narrow && <span className="tabular w-[60px] shrink-0 whitespace-nowrap pt-px text-xs text-subtle">{clock(m.start)}</span>}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-fg" title={m.title}>
            {m.title}
            {past && <span className="font-normal"> (over)</span>}
          </div>
          <div title={who || undefined} className="truncate text-xs text-subtle">
            {narrow && `${clock(m.start)} · `}
            {m.kind !== "internal" ? `${KIND_LABEL[m.kind]} · ` : ""}
            {who || "Just your team"}
          </div>
          {alone && !open && m.points.slice(0, 2).map((p) => (
            <div key={p} title={p} className="mt-0.5 line-clamp-2 text-xs text-muted">{p}</div>
          ))}
        </div>
      </button>
      {open && (
        <div className={cn("mt-2 space-y-1.5 text-xs leading-relaxed text-muted", !narrow && "pl-[72px]")}>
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
  const [past, setPast] = useState(false);
  const [measured, width] = useSize();
  if (data.error) return <CardError error={data.error} retry={() => void data.reload()} />;
  if (!data.data) return <Loading />;
  if (!data.data.connected) return <SetUp to={settingsLink("calendar")} action="Link Google Calendar">Today's meetings, with notes on who you're meeting.</SetUp>;
  if (data.data.events.length === 0) return <Nothing>No meetings today.</Nothing>;
  const { earlier, ahead } = aroundNow(data.data.events, new Date());
  const meeting = (past: boolean) => (m: MeetingPrep) => <Meeting key={m.id} m={m} aiOn={!!me?.server?.ai_enabled} past={past} alone={!past && ahead.length === 1} narrow={width < NARROW} />;
  return (
    <div ref={measured} className={list}>
      {earlier.length > 0 && (
        <Fact>
          <TextButton quiet onClick={() => setPast(!past)} aria-expanded={past}>
            {past ? `Hide ${earlier.length} earlier` : `${earlier.length} earlier`}
          </TextButton>
        </Fact>
      )}
      {past && earlier.map(meeting(true))}
      {ahead.map(meeting(false))}
      {ahead.length === 0 && <p className="px-3 pt-1 text-sm text-subtle">No more meetings today.</p>}
    </div>
  );
}

// ---- Systems ----

const now = (m: Monitor) => notCheckedSince(m) ?? [m.status === "down" && "Down", uptimeText(m), m.latency_ms !== null && latency(m.latency_ms)].filter(Boolean).join(" · ");

export function SystemsPanel() {
  const navigate = useNavigate();
  const systems = useAsync("systems", () => api.systems());
  const d = systems.data;
  if (systems.error) return <CardError error={systems.error} retry={() => void systems.reload()} />;
  if (!d) return <Loading />;
  if (d.monitors.length === 0)
    return <SetUp to="/systems" action="Add a website to watch">Hear about it when your site goes down.</SetUp>;
  const open = d.incidents.filter((i) => !i.resolved_at);
  return (
    <div className={list}>
      <div>
        {downFirst(d.monitors).map((m) => (
          <button key={m.id} onClick={() => navigate("/systems")} className={line}>
            <StatusDot status={statusNow(m)} />
            <span title={m.name} className="max-w-[60%] shrink-0 truncate text-fg">
              {m.name}
            </span>
            <span title={now(m)} className="tabular min-w-0 flex-1 truncate text-right text-xs text-subtle">
              {now(m)}
            </span>
          </button>
        ))}
      </div>
      {open.length > 0 && (
        <div className="mt-2">
          {open.map((i) => (
            <button
              key={i.id}
              onClick={() => navigate(`/systems?incident=${i.id}`)}
              className={cn(row, "text-xs text-muted")}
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
    if ((activity.error as { status?: number }).status === 409) return <SetUp to={settingsLink("github")} action="Link GitHub">What shipped this week.</SetUp>;
    return <CardError error={activity.error} retry={() => void activity.reload()} />;
  }
  if (!activity.data) return <Loading />;
  const prs = activity.data.repos
    .flatMap((r) => r.merged_pull_requests.map((p) => ({ ...p, repo: r.repo })))
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
  const commits = activity.data.repos.flatMap((r) => r.commits.map((c) => ({ ...c, repo: r.repo })));
  if (prs.length === 0 && commits.length === 0) return <Nothing>Nothing shipped in the last 7 days.</Nothing>;
  // Work that goes straight to the main branch ships too, without a pull request.
  const shipped = prs.length
    ? prs.map((p) => ({ key: `${p.repo}#${p.number}`, title: p.title, more: `#${p.number} · ${p.repo}`, at: p.merged_at, url: p.url }))
    : commits.map((c) => ({ key: c.sha, title: c.message, more: [c.author, c.repo].filter(Boolean).join(" · "), at: c.date, url: c.url })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <div className={list}>
      <Fact>
        <span title={`${count(shipped.length)} ${prs.length ? "merged" : shipped.length === 1 ? "commit" : "commits"} in the last 7 days`}>{count(shipped.length)} this week</span>
      </Fact>
      {shipped.map((s) => (
        <button key={s.key} onClick={() => void openExternal(s.url)} title={`${s.title}\n${s.more}`} className={line}>
          <span className="min-w-0 flex-1 truncate text-fg">{s.title}</span>
          <span className="shrink-0 text-xs text-subtle">{timeAgo(s.at)}</span>
        </button>
      ))}
    </div>
  );
}

// ---- Investor update ----

export function InvestorsPanel() {
  const navigate = useNavigate();
  const updates = useAsync("updates", () => api.updates());
  if (updates.error) return <CardError error={updates.error} retry={() => void updates.reload()} />;
  if (!updates.data) return <Loading />;
  const now = new Date();
  const { draft, sent, last: lastSent } = standing(updates.data.updates, now);
  const left = draft ? unfilled(draft.body).length : 0;
  // It was given to Gmail, so it is no plain draft any more. Its page says what to do.
  const onItsWay = draft?.send ? { going: "Sending", not_saved: "Went out, not written down", unknown: "May have gone out", no: null }[stateOf(draft.send)] : null;
  const month = monthName(now);
  const people = lastSent?.recipients.length ?? 0;
  const words = draft ? draft.subject : lastSent ? `Sent ${timeAgo(lastSent.sent_at)} to ${people} ${people === 1 ? "investor" : "investors"}.` : `${month}'s update isn't sent.`;
  return (
    <div className={cn(page, "pb-4")}>
      {draft && <Fact inset="px-0">{onItsWay ?? (left ? partsLeft(left) : "Draft ready")}</Fact>}
      <div title={words} className={cn("line-clamp-2 text-sm", draft ? "font-medium text-fg" : "text-muted")}>{words}</div>
      <Button size="sm" variant="secondary" className="mt-3" onClick={() => navigate(draft || sent ? `/updates?id=${(draft ?? sent)!.id}` : "/updates?new=1")}>
        {onItsWay ? "Open it" : draft ? (left ? "Finish it" : "Review draft") : sent ? "Read it" : "Draft it"}
      </Button>
    </div>
  );
}

// ---- Ask ----

export function AskPanel() {
  const navigate = useNavigate();
  const { ask, me } = useApp();
  const [q, setQ] = useState("");
  const aiOff = me?.server && !me.server.ai_enabled;
  return (
    <div className={cn(page, "pt-1")}>
      {aiOff && (
        <Fact inset="px-0">
          <TextButton quiet title="Other answers need an AI model" onClick={() => navigate(settingsLink("ai"))}>
            Set up AI
          </TextButton>
        </Fact>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask(q);
          setQ("");
        }}
        className="flex h-8 shrink-0 items-center gap-2 rounded-lg border border-edge px-3 ring-[rgb(var(--ring))] focus-within:ring-1"
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Ask about the business"
          placeholder="Ask anything"
          className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
        <kbd className="text-2xs text-subtle">{modKey}K</kbd>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {roleDef(roleOf(me)).questions.slice(0, 2).map((s) => (
          <button key={s} title={s} onClick={() => void ask(s)} className="press-fill h-7 max-w-full truncate rounded-lg bg-base-3 px-2.5 text-left text-xs text-muted transition-colors hover:bg-base-4 hover:text-fg">
            {s}
          </button>
        ))}
      </div>
          </div>
  );
}
