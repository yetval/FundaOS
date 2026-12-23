import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bone, Button, Card, Chip, ErrorNote, PageHeader, StatusDot } from "../components/ui";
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
  const { data, error, loading, reload } = useAsync("systems", () => api.systems());
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [addError, setAddError] = useState<Error | null>(null);
  const none = data?.monitors.length === 0;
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
        actions={
          !none && (
            <>
              <Button onClick={() => setAdding((v) => !v)}>
                <Plus className="h-4 w-4" /> Add website
              </Button>
              <Button onClick={checkNow} disabled={checking}>
                <RefreshCw className={cn("h-4 w-4", checking && "animate-spin")} /> Check now
              </Button>
            </>
          )
        }
      />
      <div className="mx-8 space-y-6">
        {(adding || none) && (
          <Card className="p-4">
            <form onSubmit={add} className="flex flex-wrap items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name (e.g. Website)"
                aria-label="Name"
                className="w-48 rounded-lg border border-base bg-base px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
              />
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoFocus
                placeholder="https://yourstartup.com"
                aria-label="Website or API address"
                required
                className="min-w-64 flex-1 rounded-lg border border-base bg-base px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
              />
              <Button variant="primary" type="submit">
                Start monitoring
              </Button>
            </form>
            <ErrorNote error={addError} className="mt-3" />
            {none && <p className="mt-3 text-[12px] text-subtle">FundaOS opens it every minute, and tells you here and in your brief when it's down.</p>}
          </Card>
        )}

        <ErrorNote error={error} />
        {loading && !data && (
          <div className="appear-late grid gap-3 md:grid-cols-2" aria-busy="true" aria-label="Loading">
            {[0, 1].map((i) => (
              <Card key={i} className="space-y-3 px-5 py-5">
                <Bone className="w-24" />
                <Bone className="w-48" />
                <Bone className="mt-6 w-64" />
              </Card>
            ))}
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {data?.monitors.map((m) => (
            <Card key={m.id} className="group px-5 py-4">
              <div className="flex items-center gap-3">
                <StatusDot status={m.status} />
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-fg">{m.name}</div>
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
          <h2 className="mb-3 text-[15px] font-semibold text-fg">Incidents, last 7 days</h2>
          {data && data.incidents.length === 0 && (
            <div className="text-[13px] text-subtle">No incidents in the last 7 days. When a check fails, it shows up here with an explanation.</div>
          )}
          <div className="space-y-2">
            {data?.incidents.map((i) => {
              const open = incidentId === String(i.id);
              return (
                <div key={i.id} className={cn("overflow-hidden rounded-xl border bg-base-2", open ? "border-[rgb(var(--fg-3))]" : "border-base")}>
                  <button
                    onClick={() => setParams(open ? {} : { incident: String(i.id) })}
                    aria-expanded={open}
                    className="flex w-full items-center gap-4 px-4 py-3 text-left transition-colors duration-150 hover:bg-base-3"
                  >
                    <StatusDot status={i.resolved_at ? "up" : "down"} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-fg">
                        {i.monitor} {i.resolved_at ? "was down" : "is down"} · {duration(i)}
                      </div>
                      {!open && <div className="truncate text-[12px] text-subtle">{i.summary || i.cause}</div>}
                    </div>
                    <div className="shrink-0 text-[12px] text-subtle">
                      {new Date(i.started_at).toLocaleDateString([], { weekday: "short" })} {clock(i.started_at)}
                    </div>
                  </button>
                  {open && <IncidentDetail id={i.id} onClose={() => setParams({})} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function IncidentDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, setData, error } = useAsync(`incident:${id}`, () => api.incident(id));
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
    <div className="border-t border-base px-4 pb-4 pt-3">
      <ErrorNote error={error} />
      {!data ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-3 w-2/3 animate-pulse rounded bg-base-3" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-base-3" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-subtle">
            Started {new Date(data.started_at).toLocaleString()} · {duration(data)}
            {data.resolved_at ? <Chip tone="good">Recovered</Chip> : <Chip tone="bad">Ongoing</Chip>}
          </div>
          <div className="mt-3 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-fg">What happened</div>
              <p className="selectable mt-1 max-w-[70ch] text-[13px] leading-relaxed text-muted">{data.summary || "No explanation yet."}</p>
              <ErrorNote error={explainError} className="mt-2" />
            </div>
            <Button variant="secondary" onClick={explain} loading={explaining}>
              {explaining ? "Investigating" : data.summary ? "Explain again" : "Explain"}
            </Button>
          </div>
          <h3 className="mb-2 mt-5 text-[13px] font-semibold text-fg">Check log</h3>
          <div className="selectable overflow-hidden rounded-lg border border-base bg-base font-mono text-[12px]">
            {(data.log ?? []).map((l, idx) => (
              <div key={idx} className={cn("flex gap-3 border-b border-base px-3 py-1.5 last:border-0", !l.ok && "text-bad")}>
                <span className="shrink-0 text-subtle">{clock(l.at)}</span>
                <span className="w-10 shrink-0">{l.status ?? "ERR"}</span>
                <span className="w-16 shrink-0 text-right text-subtle">{l.latency_ms ?? "—"}ms</span>
                <span className="min-w-0 flex-1 truncate">{l.error ?? "ok"}</span>
              </div>
            ))}
          </div>
          <button onClick={onClose} className="mt-3 text-[12px] text-subtle hover:text-fg">
            Collapse
          </button>
        </>
      )}
    </div>
  );
}
