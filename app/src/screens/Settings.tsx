import { useState } from "react";
import Connections from "../components/Connections";
import { Button, Card, ErrorNote, PageHeader } from "../components/ui";
import { api, apiUrl, setApiUrl } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { parseAmount, parseEmails } from "../lib/utils";
import { devToken, firebaseEnabled, setDevToken, useAuth } from "../lib/auth";

const input = "w-full rounded-lg border border-base bg-base px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none";

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold text-fg">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-subtle">{hint}</p>}
      <div className="mt-4">{children}</div>
    </Card>
  );
}

export default function Settings() {
  const { me, setMe } = useApp();
  const { signOut } = useAuth();
  const [form, setForm] = useState({
    name: me?.name || "",
    company_name: me?.company_name || "",
    cash_on_hand: me?.cash_on_hand?.toString() || "",
    monthly_expenses: me?.monthly_expenses?.toString() || "",
    voice_notes: me?.voice_notes || "",
    investor_emails: (me?.investor_emails || []).join(", "),
    github_repos: (me?.github_repos || []).join(", "),
  });
  const [server, setServer] = useState(apiUrl());
  const [token, setToken] = useState(devToken());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [dark, setDark] = useState(document.documentElement.classList.contains("dark"));

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setError(null);
    try {
      const investors = parseEmails(form.investor_emails);
      if (investors.invalid.length) throw new Error(`Check this investor email: ${investors.invalid.join(", ")}`);
      const updated = await api.updateMe({
        name: form.name,
        company_name: form.company_name,
        cash_on_hand: parseAmount(form.cash_on_hand, "Cash in the bank"),
        monthly_expenses: parseAmount(form.monthly_expenses, "Monthly expenses"),
        voice_notes: form.voice_notes,
        investor_emails: investors.valid,
        github_repos: form.github_repos.split(/[,\s]+/).filter(Boolean),
      });
      cache.clear();
      setMe({ ...updated, server: me?.server });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setError(e as Error);
    }
  }

  function saveServer() {
    setApiUrl(server);
    if (!firebaseEnabled) setDevToken(token);
    window.location.reload();
  }

  function toggleTheme() {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("fundaos.theme", next ? "dark" : "light");
    setDark(next);
  }

  return (
    <div className="pb-16">
      <PageHeader title="Settings" />
      <div className="mx-8 grid max-w-3xl gap-6">
        <Section title="Connected accounts" hint="Tokens are held by your own Nango server, never in this app.">
          <Connections />
        </Section>

        <Section title="Company">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-subtle">
              Your name
              <input className={`${input} mt-1`} value={form.name} onChange={set("name")} />
            </label>
            <label className="text-xs text-subtle">
              Company
              <input className={`${input} mt-1`} value={form.company_name} onChange={set("company_name")} />
            </label>
            <label className="text-xs text-subtle">
              Cash in the bank (USD)
              <input className={`${input} mt-1`} value={form.cash_on_hand} onChange={set("cash_on_hand")} inputMode="decimal" />
            </label>
            <label className="text-xs text-subtle">
              Monthly expenses (USD)
              <input className={`${input} mt-1`} value={form.monthly_expenses} onChange={set("monthly_expenses")} inputMode="decimal" />
            </label>
            <label className="col-span-2 text-xs text-subtle">
              Investor emails (for the monthly update)
              <input className={`${input} mt-1`} value={form.investor_emails} onChange={set("investor_emails")} />
            </label>
            <label className="col-span-2 text-xs text-subtle">
              GitHub repos to watch (owner/repo, up to 5; empty = your 3 most active)
              <input className={`${input} mt-1`} value={form.github_repos} onChange={set("github_repos")} placeholder="acme/app, acme/api" />
            </label>
            <label className="col-span-2 text-xs text-subtle">
              How you write (used for drafted replies and updates)
              <textarea
                className={`${input} mt-1`}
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
            {saved && <span className="text-sm text-good">Saved</span>}
          </div>
          <ErrorNote error={error} className="mt-3" />
        </Section>

        <Section title="Server" hint="Where your FundaOS backend runs.">
          <div className="grid gap-3">
            <label className="text-xs text-subtle">
              API address
              <input className={`${input} mt-1`} value={server} onChange={(e) => setServer(e.target.value)} />
            </label>
            {!firebaseEnabled && (
              <label className="text-xs text-subtle">
                Access token (DEV_TOKEN on the server)
                <input className={`${input} mt-1`} type="password" value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
            )}
          </div>
          <div className="mt-4 flex gap-2">
            <Button onClick={saveServer}>Save and reconnect</Button>
            <Button variant="ghost" onClick={toggleTheme}>
              {dark ? "Light mode" : "Dark mode"}
            </Button>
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
