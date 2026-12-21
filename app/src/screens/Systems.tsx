import { Plus, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Card, Chip, ErrorNote, PageHeader, Spinner, StatusDot } from "../components/ui";
import { api, type Incident } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { clock, cn, timeAgo } from "../lib/utils";

function duration(i: Incident): string {
  const end = i.resolved_at ? new Date(i.resolved_at).getTime() : Date.now();
  const mins = Math.max(1, Math.round((end - new Date(i.started_at).getTime()) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export default function Systems() {
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useAsync(() => api.systems(), []);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [addError, setAddError] = useState<Error | null>(null);
  const incidentId = params.get("incident");

  async function checkNow() {
    setChecking(true);
    await api.checkNow().catch(() => undefined);
    await reload();
    setChecking(false);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    try {
      await api.addMonitor(name || "Website", url);
      setName("");
      setUrl("");
      setAdding(false);
      await reload();
    } catch (err) {
      setAddError(err as Error);
    }
  }

  async function remove(id: number) {
    await api.deleteMonitor(id).catch(() => undefined);
    await reload();
  }

  return (
    <div className="pb-16">
      <PageHeader
        title="Systems"
        subtitle="Is your website up? Checked every minute, with incidents explained in plain English."
        actions={
          <>
            <Button onClick={() => setAdding((v) => !v)}>
              <Plus className="h-4 w-4" /> Add website
            </Button>
            <Button onClick={checkNow} disabled={checking}>
              <RefreshCw className={cn("h-4 w-4", checking && "animate-spin")} /> Check now
            </Button>
          </>
        }
      />
      <div className="mx-8 space-y-6">
        {adding && (
          <Card className="p-4">
            <form onSubmit={add} className="flex flex-wrap items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name (e.g. Website)"
                className="w-48 rounded-lg border border-base bg-base px-3 py-2 text-sm text-base focus:outline-none"
              />
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://yourstartup.com"
                required
                className="min-w-64 flex-1 rounded-lg border border-base bg-base px-3 py-2 text-sm text-base focus:outline-none"
              />
              <Button variant="primary" type="submit">
                Start monitoring
              </Button>
            </form>
            <ErrorNote error={addError} className="mt-3" />
          </Card>
        )}

        <ErrorNote error={error} />
        {loading && !data && <Spinner />}

        {data && data.monitors.length === 0 && (
          <Card className="px-5 py-6 text-sm text-muted">Add your website or API address and FundaOS will check it every minute.</Card>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {data?.monitors.map((m) => (
            <Card key={m.id} className="group px-5 py-4">
              <div className="flex items-center gap-3">
                <StatusDot status={m.status} />
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-base">{m.name}</div>
                  <div className="truncate text-xs text-subtle">{m.url}</div>
                </div>
                <button
                  onClick={() => remove(m.id)}
                  className="rounded p-1 text-subtle opacity-0 transition-opacity hover:text-bad group-hover:opacity-100"
                  title="Stop monitoring"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 flex gap-6 text-xs text-muted">
                <div>
                  <div className="text-subtle">Status</div>
                  <div className={cn("mt-0.5 font-medium", m.status === "down" ? "text-bad" : m.status === "up" ? "text-good" : "")}>
                    {m.status === "up" ? "Up" : m.status === "down" ? "Down" : "Not checked yet"}
                  </div>
                </div>
                <div>
                  <div className="text-subtle">Uptime 24h</div>
                  <div className="mt-0.5 font-medium tabular-nums">{m.uptime_24h !== null ? `${m.uptime_24h}%` : "—"}</div>
                </div>
                <div>
                  <div className="text-subtle">Response</div>
                  <div className="mt-0.5 font-medium tabular-nums">{m.latency_ms !== null ? `${m.latency_ms} ms` : "—"}</div>
                </div>
                <div>
                  <div className="text-subtle">Checked</div>
                  <div className="mt-0.5 font-medium">{timeAgo(m.last_checked_at) || "—"}</div>
                </div>
              </div>
            </Card>
          ))}
        </div>

        <div>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.16em] text-subtle">Incidents, last 7 days</h2>
          {data && data.incidents.length === 0 && <div className="text-sm text-subtle">No incidents. 🎉</div>}
          <div className="space-y-2">
            {data?.incidents.map((i) => (
              <button
                key={i.id}
                onClick={() => setParams({ incident: String(i.id) })}
                className="flex w-full items-center gap-4 rounded-xl border border-base bg-base-2 px-4 py-3 text-left hover:border-accent/50"
              >
                <StatusDot status={i.resolved_at ? "up" : "down"} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-base">
                    {i.monitor} {i.resolved_at ? "was down" : "is down"} · {duration(i)}
                  </div>
                  <div className="truncate text-xs text-subtle">{i.summary || i.cause}</div>
                </div>
                <div className="shrink-0 text-xs text-subtle">
                  {new Date(i.started_at).toLocaleDateString([], { weekday: "short" })} {clock(i.started_at)}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {incidentId && <IncidentPanel id={Number(incidentId)} onClose={() => setParams({})} />}
    </div>
  );
}

function IncidentPanel({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, setData, error } = useAsync(() => api.incident(id), [id]);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<Error | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function explain() {
    setExplaining(true);
    setExplainError(null);
    try {
      setData(await api.explainIncident(id));
    } catch (e) {
      setExplainError(e as Error);
    } finally {
      setExplaining(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onClick={onClose}>
      <div className="h-full w-[560px] max-w-[95vw] overflow-y-auto border-l border-base bg-base p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-base">Incident</h2>
          <button onClick={onClose} className="p-1 text-subtle hover:text-base">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ErrorNote error={error} className="mt-3" />
        {!data ? (
          <Spinner className="mt-6" />
        ) : (
          <>
            <div className="mt-2 text-sm text-muted">
              {data.monitor} · started {new Date(data.started_at).toLocaleString()} · {duration(data)}{" "}
              {data.resolved_at ? <Chip tone="good">recovered</Chip> : <Chip tone="bad">ongoing</Chip>}
            </div>
            <div className="mt-5 rounded-2xl border border-accent/40 bg-base-2 p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-base">
                <Sparkles className="h-4 w-4 text-accent" /> What happened
                <span className="flex-1" />
                <Button variant="ghost" className="px-2 py-1 text-xs" onClick={explain} disabled={explaining}>
                  {explaining ? "Investigating…" : data.summary ? "Re-explain" : "Explain"}
                </Button>
              </div>
              <p className="selectable text-sm leading-relaxed text-muted">{data.summary || "No explanation yet."}</p>
              <ErrorNote error={explainError} className="mt-2" />
            </div>
            <h3 className="mt-6 mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-subtle">Check log</h3>
            <div className="selectable overflow-hidden rounded-xl border border-base bg-base-2 font-mono text-[12px]">
              {(data.log ?? []).map((l, idx) => (
                <div key={idx} className={cn("flex gap-3 border-b border-base px-3 py-1.5 last:border-0", !l.ok && "text-bad")}>
                  <span className="shrink-0 text-subtle">{clock(l.at)}</span>
                  <span className="w-10 shrink-0">{l.status ?? "ERR"}</span>
                  <span className="w-16 shrink-0 text-right text-subtle">{l.latency_ms ?? "—"}ms</span>
                  <span className="min-w-0 flex-1 truncate">{l.error ?? "ok"}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
