import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AiAccess, AiLoading, ModelPicker, useAi } from "../components/AiModels";
import AppPicker from "../components/AppPicker";
import LinkApps, { useApps } from "../components/LinkApps";
import { Brand, Button, ErrorNote, fieldClass, pickClass, Spinner } from "../components/ui";
import { api, type BusinessType, type Metrics, type Role } from "../lib/api";
import { useApp } from "../lib/app";
import { EMPTY_PLAN, forecast, forecastText, runwaySource, untilText } from "../lib/runway";
import { usingLocal } from "../lib/server";
import { cn, money, parseAmount, parseEmails } from "../lib/utils";
import { BUSINESS_TYPES } from "../workspace/catalog";
import { roleOf, ROLES } from "../workspace/roles";

const ALL = ["You", "Money", "Business", "Apps", "Link", "AI models", "Website", "Investors"] as const;
type Step = (typeof ALL)[number];
/** A new company sees its runway from two numbers first, then links apps. The other steps wait in Settings and on the screens that need them. */
const FIRST: readonly Step[] = ["You", "Money", "Business", "Apps", "Link"];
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
const choice = (on: boolean) => cn("rounded-lg px-3 py-2.5 text-left transition-colors", pickClass(on), !on && "bg-base-2 hover:bg-base-3");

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
  const navigate = useNavigate();
  const [again] = useState(Boolean(me?.onboarded)); // finishing the first run must not turn it into the longer one
  const steps: readonly Step[] = again ? ALL : FIRST;
  const [step, setStep] = useState(0);
  const [name, setName] = useState(me?.name === "Founder" ? "" : me?.name || "");
  const [company, setCompany] = useState(me?.company_name || "");
  const [role, setRole] = useState<Role | null>(again ? roleOf(me) : (me?.role ?? null));
  const [business, setBusiness] = useState<BusinessType | null>(me?.business_type ?? null);
  const [picked, setPicked] = useState<string[]>(me?.selected_apps ?? []);
  const [siteUrl, setSiteUrl] = useState("");
  const [cash, setCash] = useState(me?.cash_on_hand?.toString() || "");
  const [expenses, setExpenses] = useState(me?.monthly_expenses?.toString() || "");
  const [investors, setInvestors] = useState((me?.investor_emails || []).join(", "));
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const apps = useApps();
  const ai = useAi();
  const at = steps[step];
  const last = step === steps.length - 1;

  const onTyped = useCallback((typed: boolean) => {
    setUnsaved(typed);
    setError(null);
  }, []);

  const update = async (patch: Parameters<typeof api.updateMe>[0]) => {
    const updated = await api.updateMe(patch);
    setMe((now) => ({ ...updated, server: now?.server }));
  };

  const save: Record<Step, () => Promise<unknown>> = {
    You: async () => {
      if (!name.trim()) throw new Error("Add your name. Your replies are signed with it.");
      if (!company.trim()) throw new Error("Add your company. It's in the subject of your investor update.");
      if (!role) throw new Error("Pick what you do. It decides what your home board shows.");
      await update({ name: name.trim(), company_name: company.trim() });
      if (again) await switchRole(role);
      else await update({ role });
    },
    Business: async () => {
      if (!business) throw new Error("Pick the closest match. You can change it any time.");
      await update({ business_type: business });
    },
    Apps: () => update({ selected_apps: picked }),
    Link: async () => {
      if (unsaved) throw new Error("Save what you typed first, or clear it to skip.");
    },
    "AI models": async () => {
      if (unsaved) throw new Error("Save the key first, or clear the field to skip it.");
    },
    Website: async () => {
      if (!siteUrl.trim()) return;
      await api.addMonitor("Website", siteUrl.trim());
      setSiteUrl(""); // going back and forth must not add it twice
    },
    Money: () => update({ cash_on_hand: parseAmount(cash, "Cash in the bank"), monthly_expenses: parseAmount(expenses, "Monthly expenses") }),
    Investors: async () => {
      const { valid, invalid } = parseEmails(investors);
      if (invalid.length) throw new Error(`Check this email: ${invalid.join(", ")}`);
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
        if (!again) await update({ onboarded: true });
        navigate("/", { replace: true });
      } else setStep(to);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  function back() {
    setError(null);
    setStep((s) => Math.max(0, s - 1));
  }

  const wide = at === "Apps" || at === "Link" || at === "AI models";
  const next = last ? "done" : step + 1;

  return (
    <div className="flex h-full overflow-y-auto bg-base px-6">
      <div className={cn("m-auto w-full py-8", wide ? "max-w-2xl" : "max-w-lg")}>
        <div className="mb-10 flex items-center gap-2">
          <Brand />
          {again && (
            <Button variant="ghost" className="ml-auto" onClick={() => navigate("/")}>
              <X className="h-3.5 w-3.5" /> Close setup
            </Button>
          )}
        </div>
        <div className="mb-6 flex gap-1.5" {...(!again && { role: "progressbar", "aria-label": "Setup", "aria-valuemin": 1, "aria-valuemax": steps.length, "aria-valuenow": step + 1, "aria-valuetext": `Step ${step + 1} of ${steps.length}: ${at}` })}>
          {steps.map((s, i) => {
            const bar = cn("block h-1 rounded-full", i <= step ? "bg-fg" : "bg-base-3");
            return again ? (
              <button key={s} type="button" onClick={() => i !== step && void go(i)} aria-current={i === step ? "step" : undefined} className="group min-w-0 flex-1 text-left">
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
        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            transition={{ duration: 0.2 }}
            className="space-y-5"
            onKeyDown={(e) => {
              if (e.key !== "Enter" || OWN_FORMS.includes(at) || busy || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
              e.preventDefault();
              void go(next);
            }}
          >
            {at === "You" && (
              <>
                <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">Let's set up FundaOS.</h1>
                <Field label="Your name">
                  <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                </Field>
                <Field label="Company">
                  <input className={input} value={company} onChange={(e) => setCompany(e.target.value)} />
                </Field>
                <div role="group" aria-labelledby="role-label">
                  <span id="role-label" className="text-sm font-medium text-fg">
                    What do you do?
                  </span>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {ROLES.map((r) => (
                      <button key={r.id} type="button" onClick={() => { setRole(r.id); setError(null); }} aria-pressed={role === r.id} className={choice(role === r.id)}>
                        <div className="text-sm font-medium text-fg">{r.name}</div>
                        <div className="mt-0.5 text-xs leading-snug text-muted">{r.blurb}</div>
                      </button>
                    ))}
                  </div>
                  <span className="mt-1 block text-xs text-subtle">You can switch between the views any time, at the top of the app.</span>
                </div>
              </>
            )}
            {at === "Business" && (
              <>
                <Title>What kind of company is it?</Title>
                <p className="text-sm text-muted">
                  {again ? "Boards you already have stay as they are. This changes which cards are suggested." : "We'll set up your home board with the cards that fit. You can add, move and remove any of them later."}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {BUSINESS_TYPES.map((b) => (
                    <button key={b.id} onClick={() => { setBusiness(b.id); setError(null); }} aria-pressed={business === b.id} className={choice(business === b.id)}>
                      <div className="text-sm font-medium text-fg">{b.name}</div>
                      <div className="mt-0.5 text-xs leading-snug text-muted">{b.blurb}</div>
                    </button>
                  ))}
                </div>
              </>
            )}
            {at === "Apps" && (
              <>
                <Title>Which apps do you use?</Title>
                <p className="text-sm text-muted">Pick as many as you like. You link them on the next page, and can add more later in Settings.</p>
                {apps.data ? <AppPicker apps={apps.data.apps} picked={picked} onChange={setPicked} /> : <Loading error={apps.error} retry={apps.load} />}
              </>
            )}
            {at === "Link" && (
              <>
                <Title>Link your apps.</Title>
                <p className="text-sm text-muted">
                  Sign in, and your browser opens the app's own page. Some apps take a key instead, which is {usingLocal() ? "kept on this computer" : "kept on your server"}. FundaOS reads from them, and only sends email when you press Send. Skip any you want.
                  {!again && " AI is off until you pick a company under AI models."}
                </p>
                {apps.data ? (
                  <LinkApps
                    data={apps.data}
                    ids={apps.data.apps.filter((a) => a.state !== "off" || picked.includes(a.id)).map((a) => a.id)}
                    load={apps.load}
                    onLinked={refreshMe}
                    onTyped={onTyped}
                  />
                ) : (
                  <Loading error={apps.error} retry={apps.load} />
                )}
              </>
            )}
            {at === "AI models" && (
              <>
                <Title>Which AI should do the work?</Title>
                <p className="text-sm text-muted">Skip this and nothing goes to an AI company. Turn it on, and FundaOS sends the company you pick each new email to sort, urgent ones to draft a reply, and the numbers a question or your brief needs.</p>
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
            {at === "Website" && (
              <>
                <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">Which website should we watch?</h1>
                <Field label="Website or API address" hint={again ? "Adds one more to watch. Leave it empty to skip." : "Checked every minute. You'll hear about outages in your brief. Leave it empty to skip."}>
                  <input className={input} value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://yourstartup.com" autoFocus />
                </Field>
              </>
            )}
            {at === "Money" && <Money cash={cash} setCash={setCash} expenses={expenses} setExpenses={setExpenses} toLink={() => { setPicked((p) => [...new Set([...p, "mercury"])]); setStep(again ? steps.indexOf("Link") : step + 1); }} />}
            {at === "Investors" && (
              <>
                <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">Who gets your investor update?</h1>
                <Field label="Investor emails" hint="Separate with commas. You'll review every update before it sends. No investors? Leave it empty.">
                  <textarea className={input} rows={3} value={investors} onChange={(e) => setInvestors(e.target.value)} autoFocus />
                </Field>
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <ErrorNote error={error} className="mt-4" />
        <div className="mt-8 flex items-center gap-2">
          <Button variant="ghost" className="mr-auto" onClick={back} disabled={step === 0 || busy}>
            Back
          </Button>
          {!again && step > 0 && !last && (
            <Button variant="ghost" onClick={() => void go("done")} disabled={busy}>
              Finish later
            </Button>
          )}
          <Button variant="primary" onClick={() => void go(next)} loading={busy}>
            {last ? (again ? "Done" : "Open FundaOS") : "Next"} <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function Loading({ error, retry }: { error: Error | null; retry: () => unknown }) {
  return error ? <ErrorNote error={error} action={{ label: "Try again", run: () => void retry() }} /> : <Spinner />;
}

/** With a bank linked there is nothing to type. The two fields are for everyone else. */
function Money({ cash, setCash, expenses, setExpenses, toLink }: { cash: string; setCash: (v: string) => void; expenses: string; setExpenses: (v: string) => void; toLink: () => void }) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    api
      .metrics()
      .then(setMetrics, () => undefined)
      .finally(() => setLoaded(true));
  }, []);
  const today = useMemo(() => new Date(), []);
  const typed = useMemo(() => {
    try {
      const [inBank, spent] = [parseAmount(cash, "Cash"), parseAmount(expenses, "Expenses")];
      if (inBank === null || !spent) return null;
      return forecast({ cash: inBank, burn: spent - (metrics?.mrr ?? 0), mrr: metrics?.mrr ?? null }, EMPTY_PLAN, today);
    } catch {
      return null; // half typed. Saving says what is wrong with it
    }
  }, [cash, expenses, metrics, today]);
  if (!loaded) return <Spinner />;
  if (metrics?.cash_source === "mercury") {
    return (
      <>
        <Title>Your runway works itself out.</Title>
        <p className="text-sm leading-relaxed text-muted">
          {runwaySource(metrics)}: {money(metrics.cash_on_hand)} in the bank, {money(metrics.monthly_expenses)} spent in an average month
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
        <button type="button" onClick={toLink} className="hit text-fg underline underline-offset-4">
          skip this and link it
        </button>
        . Runway then follows what you really spend. With another bank, type two numbers. Leave both empty to skip.
      </p>
      <Field label="Cash in the bank (USD)">
        <input className={input} value={cash} onChange={(e) => setCash(e.target.value)} placeholder="1,200,000" inputMode="decimal" autoFocus />
      </Field>
      <Field label="Monthly expenses (USD)" hint="If your sales don't go through Stripe, take what you earn in a month off this.">
        <input className={input} value={expenses} onChange={(e) => setExpenses(e.target.value)} placeholder="85,000" inputMode="decimal" />
      </Field>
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
