import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AppPicker from "../components/AppPicker";
import LinkApps, { useApps } from "../components/LinkApps";
import { Button, ErrorNote, fieldClass, PageHeader, pickClass, Spinner } from "../components/ui";
import YourData from "../components/YourData";
import { api } from "../lib/api";
import { apiUrl, leave, localServer, openLocal, openRemote, usingLocal, type LocalMode } from "../lib/server";
import { useApp } from "../lib/app";
import { useOpenSettingsPart } from "../lib/settings";
import * as cache from "../lib/cache";
import { setDark, useDark } from "../lib/theme";
import { turn, useChoice } from "../lib/access";
import { say } from "../lib/say";
import { editable, LIMITS, parseAmount, tidied } from "../lib/amount";
import { cn, parseEmails } from "../lib/utils";
import { restartDemo } from "../lib/demo";
import { devToken, firebaseEnabled, setDevToken, useAuth } from "../lib/auth";
import { exact } from "../lib/fields";
import Reading from "../components/Reading";

const input = fieldClass;

function Section({ id, title, hint, children }: { id?: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="grid gap-x-12 gap-y-5 rounded-2xl bg-base-2 p-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <div>
        <h2 className="text-sm font-medium text-fg">{title}</h2>
        {hint && <p className="mt-1 max-w-[42ch] text-xs text-subtle">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

// What most companies start with, for someone who never picked.
const FIRST_APPS = ["gmail", "calendar", "stripe", "mercury", "github"];

/** The apps that are linked or about to be, and the tiles to pick more from. */
function AppsSection() {
  const { me, setMe, refreshMe } = useApp();
  const { data, error, load } = useApps();
  const [params] = useSearchParams();
  const wanted = params.get("open");
  const { key } = useLocation();
  const [picking, setPicking] = useState(wanted === "apps");
  useEffect(() => {
    if (wanted === "apps") setPicking(true);
  }, [wanted, key]);
  const [picked, setPicked] = useState<string[]>(me?.selected_apps ?? FIRST_APPS);
  const [saveError, setSaveError] = useState<Error | null>(null);

  function pick(ids: string[]) {
    setPicked(ids);
    setSaveError(null);
    api.updateMe({ selected_apps: ids }).then(
      ({ selected_apps }) => setMe((now) => now && { ...now, selected_apps }),
      setSaveError,
    );
  }

  if (!data) return error ? <ErrorNote error={error} action={{ label: "Try again", run: () => void load() }} /> : <Spinner />;
  const shown = data.apps.filter((a) => a.state !== "off" || picked.includes(a.id) || a.id === wanted).map((a) => a.id);
  return (
    <div id="settings-apps" tabIndex={-1} className="outline-none">
      <LinkApps data={data} ids={shown} load={load} onLinked={refreshMe} />
      <Button className="mt-5" onClick={() => setPicking(!picking)} aria-expanded={picking}>
        {picking ? "Hide the apps" : "Link more apps"}
      </Button>
      {picking && (
        <div className="mt-4">
          <AppPicker apps={data.apps} picked={picked} onChange={pick} />
        </div>
      )}
      <ErrorNote error={saveError} className="mt-3" />
    </div>
  );
}

/** On or off, saved at once. */
function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-fit items-center gap-3 rounded-lg text-sm text-fg">
      <span aria-hidden className={cn("flex h-5 w-9 rounded-full p-0.5 transition-colors duration-150", on ? "justify-end bg-fg" : "bg-[rgb(var(--edge))]")}>
        <span className="h-4 w-4 rounded-full bg-bg" />
      </span>
      {label}
    </button>
  );
}

function AccessSection() {
  const singleKeys = useChoice("singleKeys");
  const screenReader = useChoice("screenReader");
  return (
    <Section title="Keyboard and screen reader">
      <div className="grid gap-3">
        <Switch label="Single-key shortcuts" on={singleKeys} onChange={(on) => turn("singleKeys", on)} />
        <Switch label="Screen reader support in terminals" on={screenReader} onChange={(on) => turn("screenReader", on)} />
      </div>
    </Section>
  );
}

type Company = Record<"name" | "company_name" | "cash_on_hand" | "monthly_expenses" | "voice_notes" | "investor_emails" | "github_repos", string>;

// What was typed and not saved, kept for when the founder looks at another screen and comes back.
let unsaved: { id: string; form: Company } | null = null;

export default function Settings() {
  const { me, setMe } = useApp();
  const navigate = useNavigate();
  const local = usingLocal();
  const demo = local && localServer().mode === "demo";
  const { signOut } = useAuth();
  useOpenSettingsPart();
  const [form, setForm] = useState<Company>(() => (unsaved && unsaved.id === me?.id ? unsaved.form : {
    name: me?.name || "",
    company_name: me?.company_name || "",
    cash_on_hand: editable(me?.cash_on_hand),
    monthly_expenses: editable(me?.monthly_expenses),
    voice_notes: me?.voice_notes || "",
    investor_emails: (me?.investor_emails || []).join(", "),
    github_repos: (me?.github_repos || []).join(", "),
  }));
  const [typed, setTyped] = useState(unsaved !== null && unsaved.id === me?.id);
  const [server, setServer] = useState(local ? "" : apiUrl());
  const [own, setOwn] = useState(!local);
  const [switching, setSwitching] = useState(false);
  const [serverError, setServerError] = useState<Error | null>(null);
  const [token, setToken] = useState(devToken());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const dark = useDark();

  const set = (k: keyof Company) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const next = { ...form, [k]: e.target.value };
    unsaved = me ? { id: me.id, form: next } : null;
    setForm(next);
    setTyped(true);
  };

  /** An amount shows the way it was read as soon as its field is left. */
  const tidy = (k: "cash_on_hand" | "monthly_expenses") => () => setForm((f) => ({ ...f, [k]: tidied(f[k]) }));

  async function save() {
    setError(null);
    try {
      const investors = parseEmails(form.investor_emails);
      if (investors.invalid.length) throw new Error(`Check this investor email: ${investors.invalid.join(", ")}`);
      const repos = form.github_repos.split(/[,\s]+/).filter(Boolean);
      const wrong = repos.find((r) => !/^[^/]+\/[^/]+$/.test(r));
      if (wrong) throw new Error(`Write this repo as owner/repo: ${wrong}`);
      if (repos.length > 5) throw new Error("FundaOS can watch 5 repos at most.");
      const updated = await api.updateMe({
        name: form.name,
        company_name: form.company_name,
        cash_on_hand: parseAmount(form.cash_on_hand, "Cash in the bank", LIMITS.cash),
        monthly_expenses: parseAmount(form.monthly_expenses, "Monthly expenses", LIMITS.expenses),
        voice_notes: form.voice_notes,
        investor_emails: investors.valid,
        github_repos: repos,
      });
      cache.clear();
      setMe({ ...updated, server: me?.server });
      unsaved = null;
      setTyped(false);
      setSaved(true);
      say("Saved");
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setError(e as Error);
    }
  }

  async function switchTo(change: () => Promise<void>) {
    setSwitching(true);
    setServerError(null);
    try {
      await change();
      window.location.reload();
    } catch (e) {
      setServerError(e as Error);
      setSwitching(false);
    }
  }

  const open = (mode: LocalMode) =>
    void switchTo(async () => {
      await openLocal(mode);
      window.location.hash = "#/";
    });

  function saveServer() {
    if (!firebaseEnabled) setDevToken(token);
    void switchTo(() => openRemote(server));
  }

  return (
    <div className="pb-16">
      <PageHeader title="Settings" />
      <div className="mx-8 grid max-w-5xl gap-4">
        {local && !demo && (
          <Section title="Account">
            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1 text-sm">
                <div className="truncate text-fg">{localServer().account?.name || (localServer().account ? localServer().account?.email : "No account")}</div>
                {localServer().account?.name && <div className="truncate text-xs text-subtle">{localServer().account?.email}</div>}
              </div>
              <Button onClick={() => void switchTo(leave)} disabled={switching}>
                {localServer().account ? "Sign out" : "Sign in"}
              </Button>
            </div>
          </Section>
        )}

        <Section
          title="Apps"
          hint={
            local
              ? "Keys and sign-ins are saved in files on this computer. Programs you run can open them too."
              : "Keys and sign-ins are kept on your own server."
          }
        >
          <AppsSection />
        </Section>

        <Section title="AI models" hint={me?.server?.ai_enabled ? undefined : "Off. Mail is sorted and replies are written with simple rules."}>
          <Button onClick={() => navigate("/models")}>{me?.server?.ai_enabled ? "Choose models" : "Set up AI"}</Button>
        </Section>

        <Section title="Company">
          <div className="grid grid-cols-2 gap-x-4 gap-y-5">
            <label className="text-xs text-subtle">
              Your name
              <input className={`${input} mt-1.5`} value={form.name} onChange={set("name")} />
            </label>
            <label className="text-xs text-subtle">
              Company
              <input className={`${input} mt-1.5`} value={form.company_name} onChange={set("company_name")} />
            </label>
            <label className="text-xs text-subtle">
              Cash in the bank (USD)
              <input id="cash_on_hand" className={`${input} mt-1.5`} value={form.cash_on_hand} onChange={set("cash_on_hand")} onBlur={tidy("cash_on_hand")} inputMode="decimal" />
              <Reading text={form.cash_on_hand} />
            </label>
            <label className="text-xs text-subtle">
              Monthly expenses (USD)
              <input className={`${input} mt-1.5`} value={form.monthly_expenses} onChange={set("monthly_expenses")} onBlur={tidy("monthly_expenses")} inputMode="decimal" />
              <Reading text={form.monthly_expenses} />
              <span className="mt-1 block">Used until you link a bank. Without Stripe, take your monthly income off.</span>
            </label>
            <label className="col-span-2 text-xs text-subtle">
              Investor emails
              <input {...exact} className={`${input} mt-1.5`} value={form.investor_emails} onChange={set("investor_emails")} placeholder="dana@fund.vc, alex@angel.com" />
            </label>
            <label className="col-span-2 text-xs text-subtle">
              GitHub repos to watch
              <input {...exact} className={`${input} mt-1.5`} value={form.github_repos} onChange={set("github_repos")} placeholder="owner/repo, owner/repo" />
            </label>
            <label className="col-span-2 text-xs text-subtle">
              How you write
              <textarea
                className={`${input} mt-1.5`}
                rows={3}
                value={form.voice_notes}
                onChange={set("voice_notes")}
                placeholder="Short and friendly. First names. No exclamation marks."
              />
            </label>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Button variant="primary" onClick={save}>
              Save
            </Button>
            {typed && <span className="text-xs text-accent">Not saved yet</span>}
            {saved && <span className="text-sm text-good">Saved</span>}
          </div>
          <ErrorNote error={error} className="mt-3" />
        </Section>

        <Section title="Appearance">
          <div role="group" aria-label="Theme" className="flex gap-2">
            {[true, false].map((d) => (
              <Button key={String(d)} variant="ghost" aria-pressed={dark === d} onClick={() => setDark(d)} className={cn(pickClass(dark === d), dark === d && "hover:bg-base-4")}>
                {d ? "Dark" : "Light"}
              </Button>
            ))}
          </div>
        </Section>

        <AccessSection />

        <Section title="Your data">
          <YourData />
        </Section>

        <Section title="Setup">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => navigate("/setup")}>Go through setup</Button>
            {me?.server?.demo_mode && (
              <>
                <Button onClick={() => void switchTo(() => restartDemo(me, true))} disabled={switching}>
                  Set up a new company
                </Button>
                <Button onClick={() => void switchTo(() => restartDemo(me, false))} disabled={switching}>
                  Start the sample over
                </Button>
              </>
            )}
          </div>
        </Section>

        <Section id="settings-server" title="Server" hint={local ? "Runs on this computer while the app is open." : undefined}>
          {localServer().available && (
            <div className={`flex flex-wrap gap-2 ${own ? "mb-5" : ""}`}>
              {(demo || !local) && (
                <Button onClick={() => open("company")} disabled={switching}>
                  {local ? "Open my company" : "Run my company on this computer"}
                </Button>
              )}
              {!demo && (
                <Button onClick={() => open("demo")} disabled={switching}>
                  Open the sample company
                </Button>
              )}
              {!own && (
                <Button variant="ghost" onClick={() => setOwn(true)}>
                  Use another server
                </Button>
              )}
            </div>
          )}
          {own && (
            <div className="grid gap-3">
              <label className="text-xs text-subtle">
                API address
                <input {...exact} className={`${input} mt-1.5`} value={server} onChange={(e) => setServer(e.target.value)} />
              </label>
              {!firebaseEnabled && (
                <label className="text-xs text-subtle">
                  Access token (DEV_TOKEN on the server)
                  <input {...exact} className={`${input} mt-1.5`} type="password" value={token} onChange={(e) => setToken(e.target.value)} />
                </label>
              )}
            </div>
          )}
          <ErrorNote error={serverError} className="mt-3" />
          <div className="mt-4 flex gap-2">
            {own && (
              <Button onClick={saveServer} disabled={switching || !server.trim()}>
                Save and reconnect
              </Button>
            )}
            {firebaseEnabled && (
              <Button variant="ghost" onClick={() => void signOut()}>
                Sign out
              </Button>
            )}
          </div>
        </Section>
      </div>
    </div>
  );
}
