import { Cpu } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AppPicker from "../components/AppPicker";
import LinkApps, { useApps } from "../components/LinkApps";
import { Page } from "../components/page";
import { EntityRow, Skeleton } from "../components/rows";
import { areaClass, Button, Card, ErrorNote, fieldClass, tabClass } from "../components/ui";
import YourData from "../components/YourData";
import { api } from "../lib/api";
import { formOf, onlyTyped, typedIn, type Company } from "../lib/companyForm";
import { apiUrl, leave, localServer, openLocal, openRemote, usingLocal, type LocalMode } from "../lib/server";
import { useApp } from "../lib/app";
import { SECTIONS, useOpenSettingsPart, useSection, type Section } from "../lib/settings";
import * as cache from "../lib/cache";
import { useKeptState } from "../lib/kept";
import { setDark, useDark } from "../lib/theme";
import { turn, useChoice } from "../lib/access";
import { allowReload, mayReload } from "../lib/quit";
import { say } from "../lib/say";
import { LIMITS, parseAmount, tidied } from "../lib/amount";
import { cn, parseEmails } from "../lib/utils";
import { restartDemo } from "../lib/demo";
import { devToken, firebaseEnabled, setDevToken, useAuth } from "../lib/auth";
import { exact } from "../lib/fields";
import Reading from "../components/Reading";

/** A part of a section, under a name of its own. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mt-6 first:mt-0">
      <h3 className="mb-2 text-xs text-subtle">{title}</h3>
      {children}
    </section>
  );
}

/** Lines never get longer than 720px. A wide window gets what is under them as a second column instead. */
const split = "grid gap-x-10 min-[1640px]:grid-cols-[minmax(0,720px)_minmax(0,1fr)]";

const Hint = ({ children }: { children: React.ReactNode }) => <p className="mb-3 max-w-[65ch] text-xs text-subtle">{children}</p>;

// What most companies start with, for someone who never picked.
const FIRST_APPS = ["gmail", "calendar", "stripe", "mercury", "github"];

/** The apps that are linked or about to be, and the tiles to pick more from. */
function AppsSection({ apps: { data, error, load } }: { apps: ReturnType<typeof useApps> }) {
  const { me, setMe, refreshMe } = useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const wanted = params.get("open");
  const { key } = useLocation();
  const [picking, setPicking] = useState<boolean | null>(wanted === "apps" ? true : null);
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

  if (!data) return error ? <ErrorNote error={error} action={{ label: "Try again", run: () => void load() }} /> : <Skeleton row="entity" count={5} mark label="Loading your apps" />;
  const shown = data.apps.filter((a) => a.state !== "off" || picked.includes(a.id) || a.id === wanted).map((a) => a.id);
  const open = picking ?? !shown.length; // with no app here yet, picking one is all there is to do
  return (
    <div className={split}>
      <div className="min-w-0 max-w-[720px]">
        {!data.demo && <Hint>{usingLocal() ? "Keys and sign-ins are saved in files on this computer. Programs you run can open them too." : "Keys and sign-ins are kept on your own server."}</Hint>}
        <LinkApps data={data} ids={shown} load={load} onLinked={refreshMe} />
        <ul className="mt-4">
          <EntityRow
            mark={
              <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-base-3 text-muted">
                <Cpu className="h-4 w-4" />
              </span>
            }
            name="AI models"
            nameWidth={128}
            about={me?.server?.ai_enabled ? "On, with companies you picked" : "Off. Simple rules sort mail and write replies"}
            value={null}
            control={
              <Button size="sm" variant="ghost" onClick={() => navigate("/models")}>
                {me?.server?.ai_enabled ? "Choose models" : "Set up AI"}
              </Button>
            }
          />
        </ul>
        <Button className="mt-4 min-[1640px]:hidden" onClick={() => setPicking(!open)} aria-expanded={open}>
          {open ? "Hide the apps" : "Link more apps"}
        </Button>
      </div>
      {/* In a wide window the tiles have a column of their own and are always there. */}
      <div className={cn("mt-4 min-w-0 max-w-[720px] min-[1640px]:mt-0 min-[1640px]:block", !open && "hidden")}>
        <p className="mb-3 hidden text-sm text-muted min-[1640px]:block">Link more apps</p>
        <AppPicker apps={data.apps} picked={picked} onChange={pick} className="min-[1640px]:max-[1980px]:grid-cols-2" />
        <ErrorNote error={saveError} className="mt-3" />
      </div>
    </div>
  );
}

/** On or off, saved at once. */
function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-7 w-fit items-center gap-3 rounded-lg text-left text-sm text-fg transition-opacity active:opacity-60">
      <span aria-hidden className={cn("flex h-5 w-9 rounded-full p-0.5 transition-colors duration-150", on ? "justify-end bg-fg" : "bg-[rgb(var(--edge))]")}>
        <span className="h-4 w-4 rounded-full bg-bg" />
      </span>
      {label}
    </button>
  );
}

function LookSection() {
  const dark = useDark();
  const singleKeys = useChoice("singleKeys");
  const screenReader = useChoice("screenReader");
  return (
    <>
      <Group title="Theme">
        <div role="group" aria-label="Theme" className="flex gap-2">
          {[true, false].map((d) => (
            <button key={String(d)} type="button" aria-pressed={dark === d} onClick={() => setDark(d)} className={tabClass(dark === d)}>
              {d ? "Dark" : "Light"}
            </button>
          ))}
        </div>
      </Group>
      <Group title="Keyboard and screen reader">
        <div className="grid gap-2">
          <Switch label="Single-key shortcuts" on={singleKeys} onChange={(on) => turn("singleKeys", on)} />
          <Switch label="Screen reader support in terminals" on={screenReader} onChange={(on) => turn("screenReader", on)} />
        </div>
      </Group>
    </>
  );
}

// What was typed and not saved, kept for when the founder looks at another screen and comes back.
let unsaved: { id: string; form: Company; start: Company } | null = null;

/** The company's details while they are typed in. Outside the section, because the list says when they aren't saved. */
function useCompanyForm() {
  const { me, setMe } = useApp();
  const kept = unsaved && unsaved.id === me?.id ? unsaved : null;
  const [form, setForm] = useState<Company>(() => kept?.form ?? formOf(me));
  // What the fields held before anyone typed. Only the ones that differ from it are saved.
  const [start, setStart] = useState<Company>(() => kept?.start ?? formOf(me));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const savedTimer = useRef(0);
  const changed = typedIn(form, start).length > 0;
  const id = me?.id;
  useEffect(() => void (unsaved = id && changed ? { id, form, start } : null), [id, changed, form, start]);

  const set = (k: keyof Company) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [k]: value }));
    setSaved(false);
  };

  /** An amount shows the way it was read as soon as its field is left. */
  const tidy = (k: "cash_on_hand" | "monthly_expenses") => () => setForm((f) => ({ ...f, [k]: tidied(f[k]) }));

  /** True once it is saved. */
  async function save(): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    setError(null);
    try {
      const investors = parseEmails(form.investor_emails);
      if (investors.invalid.length) throw new Error(`Check this investor email: ${investors.invalid.join(", ")}`);
      const repos = form.github_repos.split(/[,\s]+/).filter(Boolean);
      const wrong = repos.find((r) => !/^[^/]+\/[^/]+$/.test(r));
      if (wrong) throw new Error(`Write this repo as owner/repo: ${wrong}`);
      if (repos.length > 5) throw new Error("FundaOS can watch 5 repos at most.");
      const updated = await api.updateMe(onlyTyped({
        name: form.name,
        company_name: form.company_name,
        cash_on_hand: parseAmount(form.cash_on_hand, "Cash in the bank", LIMITS.cash),
        monthly_expenses: parseAmount(form.monthly_expenses, "Monthly expenses", LIMITS.expenses),
        voice_notes: form.voice_notes,
        investor_emails: investors.valid,
        github_repos: repos,
      }, form, start));
      cache.clear();
      setMe({ ...updated, server: me?.server });
      // What someone typed while it was being saved stays, and the rest shows what the server has now.
      const now = formOf(updated);
      setStart(now);
      setForm((typed) => Object.fromEntries(Object.entries(now).map(([k, v]) => [k, typed[k as keyof Company] === form[k as keyof Company] ? v : typed[k as keyof Company]])) as Company);
      unsaved = null; // also when the founder went to another screen meanwhile
      setSaved(true);
      say("Saved");
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 1500);
      return true;
    } catch (e) {
      setError(e as Error);
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { form, set, tidy, save, saving, saved, changed, error };
}

function CompanySection({ company: { form, set, tidy, save, saving, saved, changed, error } }: { company: ReturnType<typeof useCompanyForm> }) {
  const fields = useRef<HTMLDivElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  // In a low window it would come up under the edge.
  useEffect(() => {
    if (error) problem.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return (
    <>
      <div ref={fields} tabIndex={-1} className={cn(split, "gap-y-5 outline-none")}>
        <div className="grid min-w-0 max-w-[720px] grid-cols-2 gap-x-4 gap-y-5">
          <label className="text-xs text-subtle">
            Your name
            <input className={`${fieldClass} mt-1.5`} value={form.name} onChange={set("name")} />
          </label>
          <label className="text-xs text-subtle">
            Company
            <input className={`${fieldClass} mt-1.5`} value={form.company_name} onChange={set("company_name")} />
          </label>
          <label className="text-xs text-subtle">
            Cash in the bank (USD)
            <input id="cash_on_hand" className={`${fieldClass} mt-1.5`} value={form.cash_on_hand} onChange={set("cash_on_hand")} onBlur={tidy("cash_on_hand")} inputMode="decimal" />
            <Reading text={form.cash_on_hand} />
          </label>
          <label className="text-xs text-subtle">
            Monthly expenses (USD)
            <input className={`${fieldClass} mt-1.5`} value={form.monthly_expenses} onChange={set("monthly_expenses")} onBlur={tidy("monthly_expenses")} inputMode="decimal" />
            <Reading text={form.monthly_expenses} />
            <span className="mt-1 block">Used until you link a bank. Without Stripe, take your monthly income off.</span>
          </label>
          <label className="col-span-2 text-xs text-subtle">
            Investor emails
            <input {...exact} className={`${fieldClass} mt-1.5`} value={form.investor_emails} onChange={set("investor_emails")} placeholder="dana@fund.vc, alex@angel.com" />
          </label>
          <label className="col-span-2 text-xs text-subtle">
            GitHub repos to watch
            <input {...exact} className={`${fieldClass} mt-1.5`} value={form.github_repos} onChange={set("github_repos")} placeholder="owner/repo, owner/repo" />
          </label>
        </div>
        <label className="flex min-w-0 max-w-[720px] flex-col text-xs text-subtle">
          How you write
          <textarea
            className={`${areaClass} mt-1.5 flex-1`}
            rows={3}
            value={form.voice_notes}
            onChange={set("voice_notes")}
            placeholder="Short and friendly. First names. No exclamation marks."
          />
        </label>
      </div>
      {(changed || saving || saved) && (
        <div className="mt-5 flex h-8 items-center gap-3">
          {(changed || saving) && (
            <Button
              variant="primary"
              loading={saving}
              onClick={(e) => {
                const button = e.currentTarget;
                // The button goes once everything is saved. The keyboard goes on from the fields.
                void save().then((done) => done && [button, document.body].includes(document.activeElement as HTMLElement) && fields.current?.focus({ preventScroll: true }));
              }}
            >
              Save
            </Button>
          )}
          {saved && !changed && <span className="text-sm text-good">Saved</span>}
        </div>
      )}
      <div ref={problem} className="max-w-[720px] scroll-mb-5">
        <ErrorNote error={error} className="mt-3" />
      </div>
    </>
  );
}

function ServerSection() {
  const local = usingLocal();
  const demo = local && localServer().mode === "demo";
  const { signOut } = useAuth();
  const [server, setServer] = useKeptState("settings:server", local ? "" : apiUrl());
  const [own, setOwn] = useKeptState("settings:own", !local);
  const [token, setToken] = useKeptState("settings:token", devToken());
  const { switching, switchTo, error } = useSwitch();
  const account = localServer().account;

  const open = (mode: LocalMode) =>
    void switchTo(async () => {
      await openLocal(mode);
      window.location.hash = "#/";
    });

  function saveServer() {
    void switchTo(async () => {
      await openRemote(server);
      if (!firebaseEnabled) setDevToken(token);
    });
  }

  return (
    <>
      {local && !demo && (
        <Group title="Account">
          <div className="flex items-center gap-4">
            <div className="min-w-0 text-sm">
              <div title={account?.name || account?.email} className="truncate text-fg">{account?.name || (account ? account.email : "No account")}</div>
              {account?.name && <div title={account.email} className="truncate text-xs text-subtle">{account.email}</div>}
            </div>
            <Button onClick={() => void switchTo(leave)} disabled={switching}>
              {account ? "Sign out" : "Sign in"}
            </Button>
          </div>
        </Group>
      )}
      <Group title={local ? "This computer" : "The server you use"}>
        {local && <Hint>Your server runs on this computer while the app is open.</Hint>}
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
          <div className="grid grid-cols-2 gap-x-4 gap-y-5">
            <label className={cn("text-xs text-subtle", firebaseEnabled && "col-span-2")}>
              API address
              <input id="server-address" {...exact} className={`${fieldClass} mt-1.5`} value={server} onChange={(e) => setServer(e.target.value)} />
            </label>
            {!firebaseEnabled && (
              <label className="text-xs text-subtle">
                Access token (DEV_TOKEN on the server)
                <input {...exact} className={`${fieldClass} mt-1.5`} type="password" value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
            )}
          </div>
        )}
        <ErrorNote error={error} className="mt-3" />
        {(own || firebaseEnabled) && (
          <div className="mt-5 flex gap-2">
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
        )}
      </Group>
    </>
  );
}

/** Goes to another company or server, which ends with a new page. */
function useSwitch() {
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  async function switchTo(change: () => Promise<void>) {
    if (!(await mayReload())) return;
    setSwitching(true);
    setError(null);
    try {
      await change();
      window.location.reload();
    } catch (e) {
      void allowReload(false);
      setError(e as Error);
      setSwitching(false);
    }
  }
  return { switching, switchTo, error };
}

function DataSection() {
  const { me } = useApp();
  const navigate = useNavigate();
  const { switching, switchTo, error } = useSwitch();
  return (
    <>
      <YourData />
      <Group title="Setup">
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
        <ErrorNote error={error} className="mt-3" />
      </Group>
    </>
  );
}

/** The sections on the left and the open one on the right. One that was opened stays as it was left, with what was typed in it. */
export default function Settings() {
  const { me } = useApp();
  const [section, show] = useSection();
  useOpenSettingsPart();
  const dark = useDark();
  const apps = useApps();
  const company = useCompanyForm();
  const [opened, setOpened] = useState<Section[]>([section]);
  if (!opened.includes(section)) setOpened([...opened, section]);
  const list = useRef<HTMLDivElement>(null);

  const linked = apps.data?.apps.filter((a) => a.state === "linked").length;
  /** What there is to say about each, at the end of its line. */
  const about: Record<Section, string> = {
    apps: linked === undefined ? "" : linked ? `${linked} linked` : "None linked",
    company: company.changed ? "Not saved yet" : (me?.company_name ?? ""),
    look: dark ? "Dark" : "Light",
    data: me?.server?.demo_mode ? "Made up" : "",
    server: usingLocal() ? "This computer" : apiUrl().replace(/^https?:\/\//, ""),
  };

  function open(id: Section) {
    show(id);
    list.current?.closest("main")?.scrollTo(0, 0);
  }

  function onKey(e: React.KeyboardEvent) {
    const at = SECTIONS.findIndex((s) => s.id === section);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: SECTIONS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const { id } = SECTIONS[(to + SECTIONS.length) % SECTIONS.length];
    open(id);
    document.getElementById(`settings-tab-${id}`)?.focus();
  }

  const body: Record<Section, React.ReactNode> = {
    apps: <AppsSection apps={apps} />,
    company: <CompanySection company={company} />,
    look: <LookSection />,
    data: <div className="max-w-[720px]"><DataSection /></div>,
    server: <div className="max-w-[720px]"><ServerSection /></div>,
  };

  return (
    <Page title="Settings" showTitle>
      {/* The bottom of the pane is 24px from the bottom of the window, so a short section has nothing to scroll. */}
      <div className="-mb-4 grid grid-cols-[clamp(300px,32.6%,420px)_minmax(0,1fr)] items-start gap-4">
        <div ref={list} role="tablist" aria-label="Settings" aria-orientation="vertical" onKeyDown={onKey} className="sticky top-2 grid min-w-0 grid-cols-1 gap-0.5">
          {SECTIONS.map(({ id, name }) => {
            const on = id === section;
            return (
              <button
                key={id}
                id={`settings-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={`settings-${id}`}
                tabIndex={on ? 0 : -1}
                onClick={() => open(id)}
                data-row-press=""
                className={cn("press-fill flex h-9 items-center gap-4 rounded-[10px] px-3 text-left text-sm transition-colors -outline-offset-2", on ? "bg-base-3 text-fg" : "row-hover text-muted")}
              >
                <span className="shrink-0 font-medium">{name}</span>
                <span title={about[id]} className={cn("ml-auto truncate text-xs", id === "company" && company.changed ? "text-accent" : "text-subtle")}>
                  {about[id]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="min-w-0">
          {SECTIONS.filter(({ id }) => id === section || opened.includes(id)).map(({ id, name }) => (
            <section key={id} id={`settings-${id}`} role="tabpanel" tabIndex={-1} aria-labelledby={`settings-tab-${id}`} hidden={id !== section} className="outline-none">
              <Card title={name} className="min-h-[calc(100vh-120px)]">
                {body[id]}
              </Card>
            </section>
          ))}
        </div>
      </div>
    </Page>
  );
}
