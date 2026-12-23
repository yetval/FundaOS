import { CalendarDays, CheckCircle2, CreditCard, ExternalLink, GitBranch, Landmark, Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Connections as ConnectionsT, type Provider } from "../lib/api";
import * as cache from "../lib/cache";
import { localServer, usingLocal } from "../lib/server";
import { openExternal } from "../lib/utils";
import Keys from "./Keys";
import { Button, ErrorNote, Spinner } from "./ui";

// `env` is the server setting that works without Nango.
const PROVIDERS: { id: Provider; label: string; why: string; icon: typeof Mail; env: string }[] = [
  { id: "gmail", label: "Gmail", why: "Triage email and draft replies", icon: Mail, env: "GMAIL_ADDRESS and GMAIL_APP_PASSWORD" },
  { id: "calendar", label: "Google Calendar", why: "Prep for every meeting today", icon: CalendarDays, env: "CALENDAR_ICS_URL" },
  { id: "stripe", label: "Stripe", why: "MRR, customers, churn", icon: CreditCard, env: "STRIPE_API_KEY" },
  { id: "mercury", label: "Mercury", why: "Real cash and burn, so runway is exact", icon: Landmark, env: "MERCURY_API_TOKEN" },
  { id: "github", label: "GitHub", why: "What shipped, and fixes for customer bugs", icon: GitBranch, env: "GITHUB_TOKEN" },
];

export default function Connections({ onKeys, onTyped }: { onKeys?: () => Promise<unknown>; onTyped?: (typed: boolean) => void }) {
  const [status, setStatus] = useState<ConnectionsT | null>(null);
  const [nango, setNango] = useState(false);
  const [waiting, setWaiting] = useState<Provider | null>(null);
  const [error, setError] = useState<Error | null>(null);

  async function load() {
    try {
      const r = await api.connections();
      setStatus(r.providers);
      setNango(r.nango_enabled);
      return r.providers;
    } catch (e) {
      setError(e as Error);
      return null;
    }
  }

  useEffect(() => {
    void load();
  }, []);

  // While the founder finishes OAuth in their browser, poll until the connection shows up.
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(async () => {
      const s = await load();
      if (s?.[waiting].connected) {
        cache.clear();
        setWaiting(null);
      }
    }, 3000);
    const stop = window.setTimeout(() => setWaiting(null), 5 * 60 * 1000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [waiting]);

  async function connect(p: Provider) {
    setError(null);
    try {
      const { connect_link } = await api.connectSession(p);
      if (!connect_link) throw new Error("The server did not return a connect link");
      await openExternal(connect_link);
      setWaiting(p);
    } catch (e) {
      setError(e as Error);
    }
  }

  if (!status) return error ? <ErrorNote error={error} /> : <Spinner />;

  const local = usingLocal();
  const list = (
    <div className="divide-y divide-[rgb(var(--border))]">
      {PROVIDERS.map(({ id, label, why, icon: Icon, env }) => {
        const s = status[id] ?? { connected: false, via: null };
        return (
          <div key={id} id={`settings-${id}`} tabIndex={-1} className="flex items-center gap-4 py-3">
            <Icon className="h-5 w-5 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-fg">{label}</div>
              <div className="text-xs text-subtle">{why}</div>
            </div>
            {s.connected ? (
              <span className="flex items-center gap-1.5 text-xs text-subtle">
                <CheckCircle2 className="h-4 w-4" /> {local && s.via !== "nango" ? "Saved" : `Connected${s.via && s.via !== "nango" ? ` (${s.via})` : ""}`}
              </span>
            ) : waiting === id ? (
              <span className="flex items-center gap-2 text-xs text-subtle">
                <Spinner /> Finish in your browser…
              </span>
            ) : nango ? (
              <Button onClick={() => connect(id)}>
                Connect <ExternalLink className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <span className="text-xs text-subtle">
                {local ? (
                  "Add it below"
                ) : (
                  <>
                    Set <code className="font-mono">{env}</code> on the server
                  </>
                )}
              </span>
            )}
          </div>
        );
      })}
      <ErrorNote error={error} />
    </div>
  );
  if (!local) return list;
  return (
    <>
      {/* Without Nango, the fields below already say what is saved. */}
      {localServer().mode === "company" && nango && <div className="mb-4">{list}</div>}
      <Keys onTyped={onTyped} onSaved={() => Promise.all([load(), onKeys?.()])} />
    </>
  );
}
