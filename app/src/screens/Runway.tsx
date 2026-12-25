import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AmountField from "../components/AmountField";
import CashChart, { CashTable } from "../components/CashChart";
import SpendingCard, { isSteady } from "../components/SpendingCard";
import { Columns, Page } from "../components/page";
import { Skeleton } from "../components/rows";
import { Bone, Button, Card, ErrorNote, IconButton, smallFieldClass, TextButton } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { api, ApiError, isOffline } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import {
  EMPTY_PLAN,
  effectText,
  forecast,
  forecastText,
  HIRE_COST,
  hiresToAdd,
  MAX_HIRES,
  MAX_MONTHLY,
  MAX_ONCE,
  monthKey,
  monthsAhead,
  monthsText,
  planLabel,
  planText,
  roundTarget,
  runwaySource,
  startingPoint,
  untilText,
  type Forecast,
  type Plan,
  type PlanItem,
} from "../lib/runway";
import { keepPlan, loadPlan, savePlan } from "../lib/runwayPlan";
import { settingsLink } from "../lib/settings";
import { useAsync } from "../lib/useAsync";
import { cn, money } from "../lib/utils";
import { useRaise } from "../workspace/panels/RolePanels";
import { UNDO_MS } from "../workspace/undo";
import SubTabs from "../components/SubTabs";
import { MONEY } from "../lib/nav";
import { monthOf, shortMonth } from "../lib/format";

/** The saved plan. Edits show at once and save themselves. */
function usePlan() {
  const stored = useAsync("runway-plan", loadPlan);
  const [edited, setEdited] = useState<Plan | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<Error | null>(null);
  const timer = useRef(0);

  const save = useCallback(() => {
    window.clearTimeout(timer.current);
    savePlan().then(
      (saved) => {
        if (!saved) return;
        setError(null);
        setState("saved");
      },
      (e: Error) => {
        setError(e);
        setState("idle");
      },
    );
  }, []);

  const change = useCallback(
    (plan: Plan) => {
      setEdited(plan);
      cache.put("runway-plan", plan);
      keepPlan(plan);
      setState("saving");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(save, 500);
    },
    [save],
  );

  useReconnect(save);
  // Tries again what an earlier visit couldn't save. Leaving the page saves what's left.
  useEffect(() => {
    save();
    return save;
  }, [save]);

  return { plan: edited ?? stored.data, loaded: stored.data !== null, loadError: stored.error, reload: stored.reload, change, state, error, save };
}

function Percent({ value, onChange, disabled }: { value: number | null; onChange: (n: number | null) => void; disabled: boolean }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  return (
    <input
      value={text}
      disabled={disabled}
      onChange={(e) => {
        const next = e.target.value.replace(",", ".");
        if (!/^-?\d{0,3}(\.\d{0,2})?$/.test(next)) return;
        const n = next === "" ? null : Number(next);
        if (n !== null && Math.abs(n) > 100) return;
        setText(next);
        onChange(Number.isNaN(n) ? null : n);
      }}
      inputMode="decimal"
      placeholder="0"
      aria-label="Monthly revenue growth in percent"
      className={cn(smallFieldClass, "tabular w-16 text-right")}
    />
  );
}

function Month({ value, onChange, label, today }: { value: string; onChange: (month: string) => void; label: string; today: Date }) {
  const months = Array.from({ length: 36 }, (_, i) => monthKey(today, i));
  if (!months.includes(value)) months.push(value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={cn(smallFieldClass, "w-auto min-w-0 flex-1")}>
      {months.sort().map((key) => {
        return (
          <option key={key} value={key}>
            {monthsAhead(key, today) === 0 ? "Now" : shortMonth(monthOf(key))}
          </option>
        );
      })}
    </select>
  );
}

function Effect({ text }: { text: string | null }) {
  return text ? <p className="tabular mt-1.5 text-xs text-subtle">{text}</p> : null;
}

/** How long the cash lasts. `label` tells two of them apart, so one alone has none. */
function Figure({ label, forecast: f, months, today, mark }: { label?: string; forecast: Forecast; months: string; today: Date; mark: string }) {
  const low = f.months !== null && f.months < 9;
  return (
    <div className="min-w-0">
      {label && (
        <div className="mb-1 flex items-center gap-2 text-xs text-subtle">
          <span className={cn("h-0.5 w-4 rounded-full", mark)} />
          {label}
        </div>
      )}
      <div className={cn("tabular text-3xl font-medium tracking-[-0.03em]", low ? "text-bad" : "text-fg")}>{months}</div>
      <div className="mt-0.5 text-sm text-muted">{untilText(f, today).replace(/^Cash lasts (.)/, (_, c: string) => c.toUpperCase())}</div>
    </div>
  );
}

export default function Runway() {
  const navigate = useNavigate();
  const location = useLocation();
  const metrics = useAsync("metrics", () => api.metrics());
  const { plan, loaded, loadError, reload, change, state, error: saveError, save } = usePlan();
  const round = useRaise();
  const today = useMemo(() => new Date(), []);
  // What the cost being typed is read as, and whose it is. It takes the line under that hire.
  const [reading, setReading] = useState<{ of: string; says: string } | null>(null);

  // Hires tried out on Home come along, unless a plan is already saved.
  const [offer, setOffer] = useState<Plan["hires"] | null>(null);
  const tried = location.state as { hires?: number; cost?: number } | null;
  // The address forgets them a moment later than the plan changes, so each visit's are taken once.
  const taken = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded || !plan || !tried?.hires || taken.current === location.key) return;
    taken.current = location.key;
    navigate(location.pathname, { replace: true, state: null });
    const hires = Array.from({ length: hiresToAdd(plan, tried, today) }, () => ({ id: crypto.randomUUID(), name: "", start: monthKey(today), monthly: tried.cost! }));
    if (!hires.length) return;
    // Never mix them into a saved plan without asking.
    if (plan.hires.length || hasItems(plan)) setOffer(hires);
    else change({ ...plan, hires });
  }, [loaded, plan, tried, change, navigate, location.pathname, location.key, today]);

  const { me, chatOpen, commandOpen } = useApp();
  const [added, setAdded] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ hire: Plan["hires"][number]; at: number } | null>(null);
  const hiresRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!removed) return;
    const t = window.setTimeout(() => setRemoved(null), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [removed]);
  function putBack() {
    if (!removed || !plan) return;
    change({ ...plan, hires: [...plan.hires.slice(0, removed.at), removed.hire, ...plan.hires.slice(removed.at)] });
    setRemoved(null);
  }
  useKeys({ z: putBack }, !chatOpen && !commandOpen);

  const m = metrics.data;
  const now = m && startingPoint(m);

  const bar = {
    title: "Runway",
    left: <SubTabs of={MONEY} />,
    status: (
      <>
        <span role="status">{saveError ? "" : state === "saving" ? "Saving… " : state === "saved" ? "Saved. " : ""}</span>
        {m && runwaySource(m, me?.server?.demo_mode)}
      </>
    ),
  };

  if (!m || !plan) {
    const error = metrics.error ?? loadError;
    return (
      <Page {...bar}>
        <Columns keep side={<Card title="Your plan">{!error && <Skeleton row="pair" count={6} label="Loading your plan" />}</Card>}>
          <Card title="Cash lasts">
            {error ? (
              <ErrorNote error={isOffline(error) ? "Your runway shows up here when the server is back." : error} action={{ label: "Try again", run: () => void Promise.all([metrics.reload(), reload()]) }} />
            ) : (
              <>
                <Skeleton row="figure" count={1} label="Loading your cash" />
                <Bone className="appear-late mt-5 h-72 rounded-lg" />
              </>
            )}
          </Card>
        </Columns>
      </Page>
    );
  }
  if (!now) {
    return (
      <Page {...bar} status={null}>
        <Columns
          keep
          side={
            <Card title="Your plan">
              <p className="text-sm text-subtle">Then try hires, growth, a one-off cost or a raise here, and see how long the cash lasts.</p>
            </Card>
          }
        >
          <Card title="Cash lasts">
            <p className="mb-4 text-sm text-muted">Needs your cash and what you spend in a month. Mercury fills in both.</p>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => navigate(settingsLink("mercury"))}>
                Link Mercury
              </Button>
              <Button onClick={() => navigate(settingsLink("company"))}>Type them in</Button>
            </div>
          </Card>
        </Columns>
      </Page>
    );
  }

  const steady = isSteady(m);
  const planned = planText(plan, now, today);
  const base = forecast(now, EMPTY_PLAN, today);
  const next = planned ? forecast(now, plan, today) : null;
  // The server's own figure, the same one Home shows.
  const baseMonths = m.runway_months !== null ? monthsText(m.runway_months) : forecastText(base);
  const effect = (item: PlanItem) => effectText(now, plan, item, today);
  const summary = `Cash over time. Today's path: ${untilText(base, today)}.${next ? ` With your plan: ${untilText(next, today)}.` : ""}`;
  const oneOff = plan.one_off ?? { amount: 0, month: monthKey(today, 1) };
  const raise = plan.raise ?? { amount: 0, month: monthKey(today, 6) };
  const target = round.data && roundTarget(round.data);
  const useTarget = () => change({ ...plan, raise: { month: monthsAhead(raise.month, today) < 0 ? monthKey(today, 6) : raise.month, amount: target! } });

  return (
    <Page {...bar}>
      <Columns
        keep
        side={
          <Card title="Your plan">
            {offer && (
              <div role="status" className="mt-3 rounded-lg bg-base-3 p-3 text-sm text-fg">
                Add the {offer.length === 1 ? "hire" : `${offer.length} hires`} you tried on Home?
                <div className="mt-2.5 flex gap-2">
                  <Button
                    className="bg-base-4"
                    disabled={plan.hires.length + offer.length > MAX_HIRES}
                    onClick={() => {
                      change({ ...plan, hires: [...plan.hires, ...offer] });
                      setOffer(null);
                    }}
                  >
                    Add {offer.length === 1 ? "it" : "them"}
                  </Button>
                  <Button variant="ghost" onClick={() => setOffer(null)}>
                    Leave out
                  </Button>
                </div>
              </div>
            )}
            {saveError && (
              <ErrorNote
                error={
                  isOffline(saveError)
                    ? "Not saved yet. It saves when the server is back."
                    : saveError instanceof ApiError && saveError.status === 422
                      ? "Not saved. Something in the plan is more than it can hold."
                      : `Not saved yet. ${saveError.message}`
                }
                action={{ label: "Try again", run: save }}
                className="mt-3"
              />
            )}

            <section ref={hiresRef} aria-label="Hires">
              <h3 className="text-sm font-medium text-fg">Hires</h3>
              {plan.hires.map((h, i) => {
                const set = (patch: Partial<typeof h>) => change({ ...plan, hires: plan.hires.map((o) => (o.id === h.id ? { ...o, ...patch } : o)) });
                const who = h.name || `hire ${i + 1}`;
                return (
                  <div key={h.id} className="mt-2 pb-2">
                    <div className="flex gap-2">
                      <input
                        autoFocus={h.id === added}
                        value={h.name}
                        maxLength={80}
                        onChange={(e) => set({ name: e.target.value })}
                        placeholder={`Hire ${i + 1}`}
                        aria-label={`Name or role of hire ${i + 1}`}
                        className={cn(smallFieldClass, "w-auto min-w-0 flex-1")}
                      />
                      <IconButton
                        label={`Remove ${who}`}
                        title="Remove"
                        onClick={() => {
                          change({ ...plan, hires: plan.hires.filter((o) => o.id !== h.id) });
                          setRemoved({ hire: h, at: i });
                          hiresRef.current?.querySelector<HTMLElement>("[data-add]")?.focus();
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </IconButton>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-muted">
                      <Month value={h.start} onChange={(start) => set({ start })} label={`Start month for ${who}`} today={today} />
                      <AmountField value={h.monthly} onChange={(monthly) => set({ monthly })} label={`Monthly cost of ${who}`} max={MAX_MONTHLY} onReading={(says) => setReading(says ? { of: h.id, says } : null)} className="min-w-24" />
                      / mo
                    </div>
                    <Effect text={reading?.of === h.id ? reading.says : effect({ hire: h.id })} />
                  </div>
                );
              })}
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2.5 mt-1"
                data-add
                disabled={plan.hires.length >= MAX_HIRES}
                onClick={() => {
                  const id = crypto.randomUUID();
                  setAdded(id);
                  change({ ...plan, hires: [...plan.hires, { id, name: "", start: monthKey(today, 1), monthly: HIRE_COST }] });
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Add a hire
              </Button>
              {plan.hires.length >= MAX_HIRES && <p className="text-xs text-subtle">{MAX_HIRES} hires is the most.</p>}
            </section>

            <section className="mt-4">
              <h3 className="text-sm font-medium text-fg">Revenue growth</h3>
              <div className="mt-1.5 flex items-center gap-2 text-sm text-muted">
                <Percent value={plan.growth_pct} onChange={(growth_pct) => change({ ...plan, growth_pct })} disabled={!now.mrr} />% a month
              </div>
              {now.mrr ? (
                <Effect text={effect("growth_pct") ?? `On top of ${money(now.mrr, m.currency)} MRR.`} />
              ) : m.connected ? (
                <Effect text="No revenue yet." />
              ) : (
                <TextButton onClick={() => navigate(settingsLink("stripe"))} className="mt-1.5 text-xs">
                  Link Stripe to plan growth
                </TextButton>
              )}
            </section>

            <section className="mt-4">
              <h3 className="text-sm font-medium text-fg">One-off cost</h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Month value={oneOff.month} onChange={(month) => change({ ...plan, one_off: { ...oneOff, month } })} label="Month of the one-off cost" today={today} />
                <AmountField value={oneOff.amount} onChange={(amount) => change({ ...plan, one_off: { ...oneOff, amount } })} label="One-off cost" max={MAX_ONCE} className="min-w-32" />
              </div>
              <Effect text={effect("one_off")} />
            </section>

            <section className="mt-4">
              <h3 className="text-sm font-medium text-fg">Raise</h3>
              {!raise.amount && !round.data && !round.error ? (
                <Bone className="mt-3 w-2/3" />
              ) : !raise.amount && target ? (
                <>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-sm text-muted">
                    <span className="tabular">
                      {money(target)}
                      {round.data!.round.value && ` ${round.data!.round.value}`}
                    </span>
                    <Button size="sm" onClick={useTarget} aria-label={`Add the ${money(target)} round to the plan`}>
                      Add
                    </Button>
                  </div>
                  <Effect text="Not in the bank, so not counted." />
                </>
              ) : (
                <>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Month value={raise.month} onChange={(month) => change({ ...plan, raise: { ...raise, month } })} label="Month the raise arrives" today={today} />
                    <AmountField value={raise.amount} onChange={(amount) => change({ ...plan, raise: { ...raise, amount } })} label="Amount raised" max={MAX_ONCE} className="min-w-32" />
                  </div>
                  <Effect text={effect("raise")} />
                  {raise.amount > 0 && raise.amount === target && round.data!.committed > 0 && <Effect text="Take off what's already in the bank." />}
                  {raise.amount > 0 && target && raise.amount !== target && (
                    <TextButton onClick={useTarget} className="mt-1.5 text-xs">
                      Use the {money(target)} target
                    </TextButton>
                  )}
                </>
              )}
            </section>
          </Card>
        }
      >
        <Card title="Cash lasts">
          <div className="mb-5 flex flex-wrap gap-x-12 gap-y-4">
            <Figure label={next ? "Today's path" : undefined} forecast={base} months={baseMonths} today={today} mark={next ? "bg-subtle" : "bg-fg"} />
            {next && <Figure label={planLabel(plan, today, now)} forecast={next} months={forecastText(next)} today={today} mark="bg-fg" />}
          </div>
          {base.months === 0 && (!next || next.months === 0) ? (
            <p className="text-sm text-muted">No cash left. Add a raise to see how long it would last.</p>
          ) : (
            <>
              <CashChart base={base} plan={next} today={today} summary={summary} />
              <CashTable base={base} plan={next} today={today} />
            </>
          )}
          <p className="mt-3 max-w-[80ch] text-xs text-subtle">
            From {money(now.cash)} and {now.burn > 0 ? `${money(now.burn)} net burn a month` : "money in that covers money out"}. {steady ? `Spending is steady at ${money(m.monthly_expenses!)} a month. ` : now.extra ? "Spending follows its trend for six months. " : ""}Changes start on the 1st.
          </p>
          {m.cash_source === "manual" && (
            <p className="mt-2 text-xs text-subtle">
              <TextButton onClick={() => navigate(settingsLink("mercury"))}>
                Link Mercury
              </TextButton>{" "}
              to use what you really spend, or{" "}
              <TextButton onClick={() => navigate(settingsLink("company"))}>
                update your numbers
              </TextButton>
              .
            </p>
          )}
        </Card>
        <SpendingCard metrics={m} />
      </Columns>
      <UndoToast label={removed && `${removed.hire.name || "Hire"} removed`} onUndo={putBack} />
    </Page>
  );
}

const hasItems = (p: Plan) => p.hires.some((h) => h.monthly > 0) || Boolean(p.growth_pct || p.one_off?.amount || p.raise?.amount);
