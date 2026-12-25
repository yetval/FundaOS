import { motion } from "framer-motion";
import { ArrowRight, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AiAccess, AiLoading, ModelPicker, useAi } from "../components/AiModels";
import AppPicker from "../components/AppPicker";
import LinkApps, { useApps } from "../components/LinkApps";
import { Skeleton } from "../components/rows";
import { areaClass, Brand, Button, ErrorNote, fieldClass, pickClass, TextButton } from "../components/ui";
import { api, type BusinessType, type Metrics, type Role } from "../lib/api";
import { useApp } from "../lib/app";
import { restartDemo } from "../lib/demo";
import { mayReload } from "../lib/quit";
import { EMPTY_PLAN, forecast, forecastText, monthsText, runwaySource, startingPoint, untilText } from "../lib/runway";
import { usingLocal } from "../lib/server";
import { OPEN } from "../lib/motion";
import { changeServer } from "../components/ServerForm";
import { editable, LIMITS, parseAmount, tidied } from "../lib/amount";
import { cn, money, parseEmails } from "../lib/utils";
import { BUSINESS_TYPES } from "../workspace/catalog";
import { roleOf, ROLES } from "../workspace/roles";
import { composing, exact } from "../lib/fields";
import Reading from "../components/Reading";

/** From Settings: every question there is. An app that is picked is linked right under it. */
const ALL = ["You", "Money", "Business", "Apps", "AI models", "Last bits"] as const;
type Step = (typeof ALL)[number] | "Link";
/**
 * What a new company is asked. The kind of business comes before the first "Finish later", because it picks the CEO's cards.
 * The other two roles have cards of their own, so they aren't asked. The rest waits in Settings and on the screens that need it.
 */
const FIRST: readonly Step[] = ["You", "Business", "Money", "Apps", "Link"];
const firstFor = (role: Role | null): readonly Step[] => (role === null || role === "ceo" ? FIRST : FIRST.filter((s) => s !== "Business"));
/** What a step is called in the address. A page that is loaded again starts where it was. */
const slug = (s: Step) => s.toLowerCase().replace(" ", "-");
/** These have forms of their own, where Enter saves. */
const OWN_FORMS: Step[] = ["Apps", "Link", "AI models"];

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-fg">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

const input = fieldClass;
const choice = (on: boolean) => cn("press-fill flex flex-col rounded-lg px-3 py-2.5 text-left transition-colors", pickClass(on), !on && "bg-base-2 hover:bg-base-3");

/** For a step without a field of its own to start in. Kept outside, so it only runs when the step opens. */
const startHere = (el: HTMLElement | null) => el?.focus();

function Title({ children }: { children: React.ReactNode }) {
  return (
    <h1 ref={startHere} tabIndex={-1} className="text-2xl font-medium tracking-[-0.02em] text-fg outline-none">
      {children}
    </h1>
  );
}

/** Setup. Shown to a new company, and again from Settings, where every step can be opened directly. */
export default function Onboarding() {
  const { me, setMe, refreshMe, switchRole } = useApp();
  const demo = Boolean(me?.server?.demo_mode);
  const navigate = useNavigate();
  const [again] = useState(Boolean(me?.onboarded)); // finishing the first run must not turn it into the longer one
  const [name, setName] = useState(me?.name === "Founder" ? "" : me?.name || "");
  const [company, setCompany] = useState(me?.company_name || "");
  const [role, setRole] = useState<Role | null>(again ? roleOf(me) : (me?.role ?? null));
  const steps: readonly Step[] = again ? ALL : firstFor(role);
  const [params, setParams] = useSearchParams();
  // Only as far as there are answers: a new company starts at the first question, whatever the address says.
  const [step, setStep] = useState(() => (again || (me?.company_name && me.role) ? Math.max(0, steps.findIndex((s) => slug(s) === params.get("step"))) : 0));
  const [business, setBusiness] = useState<BusinessType | null>(me?.business_type ?? null);
  const [picked, setPicked] = useState<string[]>(me?.selected_apps ?? []);
  const [siteUrl, setSiteUrl] = useState("");
  const [cash, setCash] = useState(editable(me?.cash_on_hand));
  const [expenses, setExpenses] = useState(editable(me?.monthly_expenses));
  const [investors, setInvestors] = useState((me?.investor_emails || []).join(", "));
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const apps = useApps();
  const ai = useAi();
  const at = steps[step];
  const last = step === steps.length - 1;
  const forward = useRef<HTMLButtonElement>(null);
  useEffect(() => setParams({ step: slug(at) }, { replace: true }), [at]); // eslint-disable-line react-hooks/exhaustive-deps

  const onTyped = useCallback((typed: boolean) => {
    setUnsaved(typed);
    setError(null);
  }, []);

  const update = async (patch: Parameters<typeof api.updateMe>[0]) => {
    const updated = await api.updateMe(patch);
    setMe((now) => ({ ...updated, server: now?.server }));
    if (demo) void apps.load(); // the sample accounts take the name and the numbers from here
  };

  const save: Record<Step, () => Promise<unknown>> = {
    You: async () => {
      if (!name.trim()) throw new Error("Add your name.");
      if (!company.trim()) throw new Error("Add your company.");
      if (!role) throw new Error("Pick what you do.");
      await update({ name: name.trim(), company_name: company.trim() });
      if (again) await switchRole(role);
      else await update({ role });
    },
    Business: async () => {
      if (!business) throw new Error("Pick the closest match.");
      await update({ business_type: business });
    },
    Apps: async () => {
      if (again && unsaved && toLink.length) throw new Error("Save the key you typed first, or clear it to skip.");
      await update({ selected_apps: picked });
    },
    Link: async () => {
      if (unsaved) throw new Error("Save what you typed first, or clear it to skip.");
    },
    "AI models": async () => {
      if (unsaved) throw new Error("Save the key first, or clear the field to skip it.");
    },
    Money: () => update({ cash_on_hand: parseAmount(cash, "Cash in the bank", LIMITS.cash), monthly_expenses: parseAmount(expenses, "Monthly expenses", LIMITS.expenses) }),
    "Last bits": async () => {
      const { valid, invalid } = parseEmails(investors);
      if (invalid.length) throw new Error(`Check this email: ${invalid.join(", ")}`);
      if (siteUrl.trim()) {
        await api.addMonitor("", siteUrl.trim());
        setSiteUrl(""); // going back and forth must not add it twice
      }
      await update({ investor_emails: valid });
    },
  };

  /** Saves this step, then opens another one. */
  async function go(to: number | "done") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // Leaving early skips the question on screen when it has no answer yet.
      if (!(to === "done" && at === "Business" && !business)) await save[at]();
      if (to === "done") {
        if (demo) await api.syncInbox().catch(() => undefined); // the sample mail is there when Home opens. Without Gmail there is none
        if (!again) await update({ onboarded: true });
        navigate("/", { replace: true });
      } else setStep(to);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  /** Enter in a field goes to the next question on the page that has no answer yet, and past the last one to the next step. */
  const unanswered = () => {
    if (at === "You") return !name.trim() ? "setup-name" : !company.trim() ? "setup-company" : !role ? "setup-role" : null;
    if (at === "Last bits") return siteUrl.trim() && !investors.trim() ? "setup-investors" : null;
    return at === "Money" && cash.trim() && !expenses.trim() ? "setup-expenses" : null;
  };

  function onEnter(e: React.KeyboardEvent) {
    if (e.key !== "Enter" || e.repeat || busy || composing(e)) return;
    const on = e.target as HTMLElement;
    const inField = on instanceof HTMLInputElement && !OWN_FORMS.includes(at);
    const chosen = (at === "You" || at === "Business") && on.getAttribute("aria-pressed") === "true";
    const heading = on.tagName === "H1" && !last;
    if (!inField && !chosen && !heading && !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    const waiting = document.getElementById(unanswered() ?? "");
    if (waiting && waiting !== on) waiting.focus();
    else void go(next);
  }

  function back() {
    setError(null);
    setUnsaved(false);
    setStep((s) => Math.max(0, s - 1));
  }

  const toLink = (apps.data?.apps ?? []).filter((a) => a.state !== "off" || picked.includes(a.id)).map((a) => a.id);
  const nothingToLink = !again && at === "Apps" && apps.data !== null && !toLink.length;
  // Without an app there is nothing to link.
  const next = last || (nothingToLink && steps[step + 2] === undefined) ? "done" : nothingToLink ? step + 2 : step + 1;

  return (
    <div className="flex h-full bg-base p-6">
      {/* The same size on every step, so the buttons stay where they are. A long step scrolls inside. */}
      <div data-frame="" className="m-auto flex h-full max-h-[600px] w-full max-w-[640px] flex-col">
        <div className="mb-6 flex h-8 shrink-0 items-center gap-2">
          <Brand />
          {!again && demo && me && (
            <Button variant="ghost" className="-mr-3 ml-auto" disabled={busy} onClick={() => void mayReload().then((yes) => (yes ? restartDemo(me, false) : undefined)).catch(setError)}>
              Use the sample company
            </Button>
          )}
          {!again && !demo && !usingLocal() && (
            <Button variant="ghost" className="-mr-3 ml-auto" disabled={busy} onClick={changeServer}>
              Change server
            </Button>
          )}
          {again && (
            <Button variant="ghost" className="-mr-3 ml-auto" onClick={() => navigate("/")}>
              <X className="h-3.5 w-3.5" /> Close setup
            </Button>
          )}
        </div>
        <div className="mb-6 flex shrink-0 gap-1.5" {...(!again && { role: "progressbar", "aria-label": "Setup", "aria-valuemin": 1, "aria-valuemax": steps.length, "aria-valuenow": step + 1, "aria-valuetext": `Step ${step + 1} of ${steps.length}: ${at}` })}>
          {steps.map((s, i) => {
            const bar = cn("block h-1 rounded-full", i <= step ? "bg-fg" : "bg-base-3");
            return again ? (
              <button key={s} type="button" onClick={() => i !== step && void go(i)} aria-current={i === step ? "step" : undefined} className="group min-w-0 flex-1 text-left transition-opacity active:opacity-60">
                <span className={bar} />
                <span className={cn("mt-1.5 block truncate text-2xs", i === step ? "text-fg" : "text-subtle group-hover:text-fg")}>{s}</span>
              </button>
            ) : (
              <div key={s} className="min-w-0 flex-1">
                <span className={bar} />
                <span className={cn("mt-1.5 block truncate text-2xs", i === step ? "text-fg" : "text-subtle")}>{s}</span>
              </div>
            );
          })}
        </div>
        {/* 16px at the sides for the rows and rings that go past the text, and 8 more at the right for the scrollbar, so the fields end where the buttons do. */}
        <div className="-ml-4 -mr-6 min-h-0 flex-1 overflow-y-scroll overflow-x-hidden px-4 pb-2">
          {/* The old step leaves at once, or someone who types fast would still be typing in it. */}
          <motion.div key={step} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={OPEN} className="space-y-5" onKeyDown={onEnter}>
            {at === "You" && (
              <>
                <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">{demo && !again ? "Set up a company." : "Let's set up FundaOS."}</h1>
                {demo && !again && <p className="text-sm text-muted">This is the demo, so make one up. Nothing you type leaves the app.</p>}
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Your name">
                    <input id="setup-name" className={input} value={name} onChange={(e) => setName(e.target.value)} autoFocus={!name || again} />
                  </Field>
                  <Field label="Company">
                    <input id="setup-company" className={input} value={company} onChange={(e) => setCompany(e.target.value)} autoFocus={Boolean(name) && !again} />
                  </Field>
                </div>
                <div role="group" aria-labelledby="role-label">
                  <span id="role-label" className="text-sm font-medium text-fg">
                    What do you do?
                  </span>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {ROLES.map((r, i) => (
                      <button key={r.id} id={i ? undefined : "setup-role"} type="button" onClick={() => { setRole(r.id); setError(null); }} aria-pressed={role === r.id} className={choice(role === r.id)}>
                        <div className="text-sm font-medium text-fg">{r.name}</div>
                        <div className="mt-0.5 text-xs text-muted">{r.blurb}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            {at === "Business" && (
              <>
                <Title>What kind of company is it?</Title>
                <p className="text-sm text-muted">
                  {again ? "Your boards stay as they are." : "This picks your first cards."}
                </p>
                <div role="group" aria-label="Kind of company" className="grid grid-cols-2 gap-2">
                  {BUSINESS_TYPES.map((b) => (
                    <button key={b.id} onClick={() => { setBusiness(b.id); setError(null); }} aria-pressed={business === b.id} className={choice(business === b.id)}>
                      <div className="text-sm font-medium text-fg">{b.name}</div>
                      <div className="mt-0.5 text-xs text-muted">{b.blurb}</div>
                    </button>
                  ))}
                </div>
              </>
            )}
            {at === "Apps" && (
              <>
                <Title>Which apps do you use?</Title>
                {again && <p className="text-sm text-muted">Each one you pick is linked under the list.</p>}
                {apps.data ? <AppPicker apps={apps.data.apps} picked={picked} onChange={setPicked} /> : <Loading error={apps.error} retry={apps.load} />}
                {again && apps.data && toLink.length > 0 && (
                  <section aria-labelledby="link-title" className="pt-1">
                    <h2 id="link-title" className="mb-2 text-sm font-medium text-fg">
                      Link them
                    </h2>
                    <LinkApps data={apps.data} ids={toLink} load={apps.load} onLinked={refreshMe} onTyped={onTyped} />
                  </section>
                )}
              </>
            )}
            {at === "Link" && (
              <>
                <Title>Link your apps.</Title>
                {!demo && (
                  <p className="text-sm text-muted">
                    Skip any you want. Keys are {usingLocal() ? "kept on this computer" : "kept on your server"}.
                  </p>
                )}
                {apps.data && !toLink.length ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted">No apps picked yet. Gmail does the most: it shows who needs you today.</p>
                    <Button onClick={() => { setError(null); setStep(steps.indexOf("Apps")); }}>Pick your apps</Button>
                  </div>
                ) : apps.data ? (
                  <LinkApps
                    data={apps.data}
                    ids={toLink}
                    load={apps.load}
                    onLinked={refreshMe}
                    onTyped={onTyped}
                    onAllLinked={demo && !again ? () => forward.current?.focus() : undefined}
                  />
                ) : (
                  <Loading error={apps.error} retry={apps.load} />
                )}
                {demo && !again && apps.data?.apps.some((a) => a.state === "linked") && <RunwayNow cash={cash} expenses={expenses} linked={apps.data} />}
              </>
            )}
            {at === "AI models" && (
              <>
                <Title>Which AI should do the work?</Title>
                <p className="text-sm text-muted">The company you pick gets each new email, and the numbers a question or your brief needs. Skip this and nothing is sent.</p>
                {ai.state ? (
                  <>
                    <ModelPicker state={ai.state} change={ai.change} />
                    <AiAccess state={ai.state} change={ai.change} onTyped={onTyped} />
                  </>
                ) : (
                  <AiLoading error={ai.error} retry={ai.load} />
                )}
              </>
            )}
            {at === "Money" && <Money sample={demo} cash={cash} setCash={setCash} expenses={expenses} setExpenses={setExpenses} toLink={() => { setError(null); setPicked((p) => [...new Set([...p, "mercury"])]); setStep(steps.indexOf("Apps")); }} />}
            {at === "Last bits" && (
              <>
                <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">Two last bits.</h1>
                <p className="text-sm text-muted">Leave empty what you don't need.</p>
                <Field label="Website or API address" hint="FundaOS checks every minute that it is up.">
                  <input {...exact} className={input} value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://yourstartup.com" autoFocus />
                </Field>
                <Field label="Investor emails" hint="Who gets your investor update.">
                  <textarea id="setup-investors" {...exact} className={cn(areaClass, "block")} rows={3} value={investors} onChange={(e) => setInvestors(e.target.value)} placeholder="dana@fund.vc, alex@angel.com" />
                </Field>
              </>
            )}
          </motion.div>
        </div>
        <ErrorNote error={error} className="mt-4 shrink-0" />
        <div className="mt-6 flex shrink-0 items-center justify-end gap-2">
          {step > 0 && (
            <Button variant="ghost" className="-ml-3 mr-auto" onClick={back} disabled={busy}>
              Back
            </Button>
          )}
          {!again && step > 0 && next !== "done" && (
            <Button variant="ghost" onClick={() => void go("done")} disabled={busy}>
              Finish later
            </Button>
          )}
          <Button ref={forward} variant="primary" onClick={() => void go(next)} loading={busy}>
            {next === "done" ? (again ? "Done" : "Open FundaOS") : "Next"} <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function Loading({ error, retry }: { error: Error | null; retry: () => unknown }) {
  return error ? <ErrorNote error={error} action={{ label: "Try again", run: () => void retry() }} /> : <Skeleton row="entity" count={5} mark label="Loading your apps" />;
}

function fromTyped(cash: string, expenses: string, mrr: number | null, today: Date) {
  try {
    const [inBank, spent] = [parseAmount(cash, "Cash"), parseAmount(expenses, "Expenses")];
    if (inBank === null || !spent) return null;
    return forecast({ cash: inBank, burn: spent - (mrr ?? 0), mrr }, EMPTY_PLAN, today);
  } catch {
    return null; // half typed. Saving says what is wrong with it
  }
}

/** Linked revenue changes the runway the founder saw two steps ago. Without a word it would look like a mistake. */
function RunwayNow({ cash, expenses, linked }: { cash: string; expenses: string; linked: unknown }) {
  const [now, setNow] = useState<Metrics | null>(null);
  useEffect(() => {
    let current = true;
    api.metrics().then((m) => current && setNow(m), () => undefined);
    return () => {
      current = false;
    };
  }, [linked]);
  const start = now?.mrr ? startingPoint(now) : null;
  const today = new Date();
  const typed = fromTyped(cash, expenses, null, today);
  if (!start || !typed) return null;
  const before = forecastText(typed);
  const after = now?.runway_months != null ? monthsText(now.runway_months) : forecastText(forecast(start, EMPTY_PLAN, today));
  return before === after ? null : (
    <p role="status" className="tabular text-sm text-muted">
      Runway was {before} from what you typed. With this revenue it's <span className="font-medium text-fg">{after}</span>.
    </p>
  );
}

/** With a bank linked there is nothing to type. The two fields are for everyone else. */
function Money({ sample, cash, setCash, expenses, setExpenses, toLink }: { sample: boolean; cash: string; setCash: (v: string) => void; expenses: string; setExpenses: (v: string) => void; toLink: () => void }) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    api
      .metrics()
      .then(setMetrics, () => undefined)
      .finally(() => setLoaded(true));
  }, []);
  const today = useMemo(() => new Date(), []);
  const typed = useMemo(() => fromTyped(cash, expenses, metrics?.mrr ?? null, today), [cash, expenses, metrics, today]);
  if (!loaded) return <Skeleton row="figure" count={2} label="Loading your numbers" />;
  if (metrics?.cash_source === "mercury") {
    return (
      <>
        <Title>Your runway works itself out.</Title>
        <p className="text-sm leading-relaxed text-muted">
          {runwaySource(metrics, sample)}: {money(metrics.cash_on_hand)} in the bank, {money(metrics.monthly_expenses)} spent in an average month
          {metrics.net_burn && metrics.net_burn > 0 ? `, and ${money(metrics.net_burn)} of that not covered by what comes in` : ""}.{" "}
          {metrics.runway_months !== null ? `That's ${metrics.runway_months} months.` : "Money in covers money out."} It updates as you spend.
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">How long will your cash last?</h1>
      <p className="text-sm text-muted">
        With Mercury,{" "}
        <TextButton onClick={toLink} className="text-fg">
          skip this and link it
        </TextButton>
        . Runway then follows what you really spend. With another bank, type two numbers. Leave both empty to skip.
      </p>
      {/* As high as it gets with how an amount is read, so the answer under it stays where it is. */}
      <div className="grid min-h-26 grid-cols-2 gap-4">
        <Field label="Cash in the bank (USD)">
          <input className={input} value={cash} onChange={(e) => setCash(e.target.value)} onBlur={() => setCash(tidied(cash))} placeholder="1,200,000" inputMode="decimal" autoFocus />
          <Reading text={cash} />
        </Field>
        <Field label="Monthly expenses (USD)" hint="Without Stripe, take your monthly income off.">
          <input id="setup-expenses" className={input} value={expenses} onChange={(e) => setExpenses(e.target.value)} onBlur={() => setExpenses(tidied(expenses))} placeholder="85,000" inputMode="decimal" />
          <Reading text={expenses} />
        </Field>
      </div>
      <div role="status" className="min-h-14">
        {typed && (
          <>
            <div className="tabular text-3xl font-medium tracking-[-0.03em] text-fg">{forecastText(typed)}</div>
            <div className="text-sm text-muted">{untilText(typed, today)}, if nothing changes.</div>
          </>
        )}
      </div>
    </>
  );
}
