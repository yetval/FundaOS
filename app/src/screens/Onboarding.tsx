import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { useCallback, useState } from "react";
import Connections from "../components/Connections";
import { Button, ErrorNote } from "../components/ui";
import { usingLocal } from "../lib/server";
import { api, type BusinessType } from "../lib/api";
import { useApp } from "../lib/app";
import { cn, parseAmount, parseEmails } from "../lib/utils";
import { BUSINESS_TYPES } from "../workspace/catalog";

const STEPS = ["You", "Business", "Accounts", "Website", "Money", "Investors"];

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-fg">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

const input = "w-full rounded-xl border border-base bg-base px-4 py-2.5 text-sm text-fg focus:border-accent focus:outline-none";

/** For a step without a field of its own to start in. Kept outside, so it only runs when the step opens. */
const startHere = (el: HTMLElement | null) => el?.focus();

export default function Onboarding() {
  const { me, setMe, refreshMe } = useApp();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(me?.name || "");
  const [company, setCompany] = useState(me?.company_name || "");
  const [business, setBusiness] = useState<BusinessType | null>(me?.business_type ?? null);
  const [siteUrl, setSiteUrl] = useState("");
  const [cash, setCash] = useState(me?.cash_on_hand?.toString() || "");
  const [expenses, setExpenses] = useState(me?.monthly_expenses?.toString() || "");
  const [investors, setInvestors] = useState((me?.investor_emails || []).join(", "));
  const [unsavedKeys, setUnsavedKeys] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const onTyped = useCallback((typed: boolean) => {
    setUnsavedKeys(typed);
    setError(null);
  }, []);

  async function next() {
    setBusy(true);
    setError(null);
    try {
      if (step === 0) setMe({ ...(await api.updateMe({ name, company_name: company })), server: me?.server });
      if (step === 1) {
        if (!business) throw new Error("Pick the closest match. You can change it any time.");
        setMe({ ...(await api.updateMe({ business_type: business })), server: me?.server });
      }
      if (step === 2 && unsavedKeys) throw new Error("Save your keys first, or clear the fields to skip them.");
      if (step === 3 && siteUrl.trim()) await api.addMonitor("Website", siteUrl.trim());
      if (step === 4)
        setMe({
          ...(await api.updateMe({
            cash_on_hand: parseAmount(cash, "Cash in the bank"),
            monthly_expenses: parseAmount(expenses, "Monthly expenses"),
          })),
          server: me?.server,
        });
      if (step === 5) {
        const { valid, invalid } = parseEmails(investors);
        if (invalid.length) throw new Error(`Check this email: ${invalid.join(", ")}`);
        const updated = await api.updateMe({ investor_emails: valid, onboarded: true });
        setMe({ ...updated, server: me?.server });
        return;
      }
      setStep((s) => s + 1);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full overflow-y-auto bg-base px-6">
      <div className="m-auto w-full max-w-lg py-8">
        <div className="mb-8 flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-fg text-xs font-black text-bg">F</div>
          <span className="font-bold text-fg">FundaOS</span>
        </div>
        <div className="mb-6 flex gap-1.5">
          {STEPS.map((s, i) => (
            <div key={s} className={cn("h-1 flex-1 rounded-full", i <= step ? "bg-fg" : "bg-base-3")} />
          ))}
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
              // The key fields have their own form, where Enter saves.
              if (e.key !== "Enter" || step === 2 || busy || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
              e.preventDefault();
              void next();
            }}
          >
            {step === 0 && (
              <>
                <h1 className="text-2xl font-semibold text-fg">Let's set up your command center.</h1>
                <Field label="Your name">
                  <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                </Field>
                <Field label="Company">
                  <input className={input} value={company} onChange={(e) => setCompany(e.target.value)} />
                </Field>
              </>
            )}
            {step === 1 && (
              <>
                <h1 ref={startHere} tabIndex={-1} className="text-2xl font-semibold text-fg outline-none">What kind of company is it?</h1>
                <p className="text-sm text-muted">We'll set up your home board with the panels that fit. You can add, move and remove any of them later.</p>
                <div className="grid grid-cols-2 gap-2">
                  {BUSINESS_TYPES.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setBusiness(b.id)}
                      aria-pressed={business === b.id}
                      className={cn(
                        "rounded-xl border px-3 py-2.5 text-left transition-colors",
                        business === b.id ? "border-[rgb(var(--fg-3))] bg-base-3" : "border-transparent bg-base-2 hover:bg-base-3",
                      )}
                    >
                      <div className="text-sm font-medium text-fg">{b.name}</div>
                      <div className="mt-0.5 text-xs leading-snug text-muted">{b.blurb}</div>
                    </button>
                  ))}
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <h1 ref={startHere} tabIndex={-1} className="text-2xl font-semibold text-fg outline-none">Connect your accounts.</h1>
                <p className="text-sm text-muted">
                  {usingLocal()
                    ? "Paste what you have. Gmail and Calendar fill most of your home board. All of it is optional, and you can do this later in Settings."
                    : "Gmail and Stripe are enough to start. GitHub is optional. You can do this later in Settings."}
                </p>
                <Connections onKeys={refreshMe} onTyped={onTyped} />
              </>
            )}
            {step === 3 && (
              <>
                <h1 className="text-2xl font-semibold text-fg">Which website should we watch?</h1>
                <Field label="Website or API address" hint="Checked every minute. You'll hear about outages in your brief. Leave it empty to skip.">
                  <input className={input} value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://yourstartup.com" autoFocus />
                </Field>
              </>
            )}
            {step === 4 && (
              <>
                <h1 className="text-2xl font-semibold text-fg">How long will your cash last?</h1>
                <p className="text-sm text-muted">{usingLocal() ? "Stays on this computer." : "Stays on your server."} Leave both empty to skip.</p>
                <Field label="Cash in the bank (USD)">
                  <input className={input} value={cash} onChange={(e) => setCash(e.target.value)} placeholder="1,200,000" inputMode="decimal" autoFocus />
                </Field>
                <Field label="Monthly expenses (USD)" hint="If your sales don't go through Stripe, take what you earn in a month off this.">
                  <input className={input} value={expenses} onChange={(e) => setExpenses(e.target.value)} placeholder="85,000" inputMode="decimal" />
                </Field>
              </>
            )}
            {step === 5 && (
              <>
                <h1 className="text-2xl font-semibold text-fg">Who gets your investor update?</h1>
                <Field label="Investor emails" hint="Separate with commas. You'll review every update before it sends. No investors? Leave it empty.">
                  <textarea className={input} rows={3} value={investors} onChange={(e) => setInvestors(e.target.value)} autoFocus />
                </Field>
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <ErrorNote error={error} className="mt-4" />
        <div className="mt-8 flex justify-between">
          <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
            Back
          </Button>
          <Button variant="primary" onClick={next} loading={busy}>
            {step === STEPS.length - 1 ? "Open FundaOS" : step === 2 || step === 3 ? "Continue" : "Next"} <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
