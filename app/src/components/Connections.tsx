import { CheckCircle2, ExternalLink, GitBranch, Mail, CreditCard } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Connections as ConnectionsT, type Provider } from "../lib/api";
import { openExternal } from "../lib/utils";
import { Button, ErrorNote, Spinner } from "./ui";

const PROVIDERS: { id: Provider; label: string; why: string; icon: typeof Mail }[] = [
  { id: "gmail", label: "Gmail", why: "Triage email and draft replies", icon: Mail },
  { id: "stripe", label: "Stripe", why: "MRR, customers, churn, runway", icon: CreditCard },
  { id: "github", label: "GitHub", why: "What shipped, and fixes for customer bugs", icon: GitBranch },
];

export default function Connections() {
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
      if (s?.[waiting].connected) setWaiting(null);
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

  return (
    <div className="space-y-2">
      {PROVIDERS.map(({ id, label, why, icon: Icon }) => {
        const s = status[id];
        return (
          <div key={id} className="flex items-center gap-4 rounded-xl border border-base bg-base px-4 py-3">
            <Icon className="h-5 w-5 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-base">{label}</div>
              <div className="text-xs text-subtle">{why}</div>
            </div>
            {s.connected ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-good">
                <CheckCircle2 className="h-4 w-4" /> Connected{s.via && s.via !== "nango" ? ` (${s.via})` : ""}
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
              <span className="text-xs text-subtle">Server needs Nango set up</span>
            )}
          </div>
        );
      })}
      <ErrorNote error={error} />
    </div>
  );
}
