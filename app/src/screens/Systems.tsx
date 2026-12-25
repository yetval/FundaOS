import { Check, ChevronDown, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bone, Button, CardTitle, Chip, ErrorNote, fieldClass, PageHeader, StatusDot } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { api, isOffline, type Incident, type Monitor } from "../lib/api";
import { say } from "../lib/say";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useKeys } from "../lib/keys";
import { removedSites } from "../lib/removedSites";
import { uptimeText, watchedBriefly } from "../lib/uptime";
import { useAsync } from "../lib/useAsync";
import { clock, cn, timeAgo } from "../lib/utils";
import { UNDO_MS } from "../workspace/undo";

function duration(i: Incident): string {
  const mins = Math.max(1, i.minutes_down);
  return `${i.watched ? "" : "at least "}${mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`}`;
}

export default function Systems() {
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useAsync("systems", () => api.systems());
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [addError, setAddError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<Error | null>(null);
  const { chatOpen, commandOpen } = useApp();
  // Removed from view at once, and from the server when the time to undo is up.
  const [removed, setRemoved] = useState<Monitor | null>(null);
  const pending = useRef<{ id: number; timer: number } | null>(null);
  const monitors = data?.monitors.filter((m) => m.id !== removed?.id && !removedSites.ids().includes(m.id));
  const none = data?.monitors.length === 0;
  const incidentId = params.get("incident");

  async function checkNow() {
    setChecking(true);
    setActionError(null);
    const done = await api.checkNow().then(() => true, (e: Error) => setActionError(e));
    await reload();
    if (done) say("Checked");
    setChecking(false);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setAddError(null);
    setSaving(true);
    try {
      if ((await api.addMonitor(name, url)).known) throw new Error("You already watch this address.");
      setName("");
      setUrl("");
      setAdding(false);
      await reload();
    } catch (err) {
      setAddError(err as Error);
    } finally {
      setSaving(false);
    }
  }

  const finish = useCallback(async () => {
    const now = pending.current;
    if (!now) return;
    pending.current = null;
    window.clearTimeout(now.timer);
    await removedSites.finish(now.id).catch(setActionError);
    await reload();
    setRemoved((m) => (m?.id === now.id ? null : m));
  }, [reload]);
  useEffect(() => () => void finish(), [finish]); // left before the time to undo was up
  useEffect(() => {
    // The window closed on these, or the server was away.
    const left = removedSites.ids().filter((id) => id !== pending.current?.id);
    if (left.length) void Promise.allSettled(left.map(removedSites.finish)).then(() => reload());
  }, [reload]);

  async function remove(m: Monitor) {
    await finish();
    removedSites.add(m.id); // so it stays gone when the window closes before the time to undo is up
    setRemoved(m);
    pending.current = { id: m.id, timer: window.setTimeout(() => void finish(), UNDO_MS) };
  }

  function putBack() {
    if (!pending.current) return;
    window.clearTimeout(pending.current.timer);
    removedSites.keep(pending.current.id);
    pending.current = null;
    setRemoved(null);
  }
  useKeys({ z: putBack }, !chatOpen && !commandOpen);

  return (
    <div className="pb-16">
      <PageHeader
        title="Systems"
        actions={
          data &&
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
          <div>
            <form onSubmit={add} className="flex flex-wrap items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name"
                aria-label="Name"
                className={cn(fieldClass, "w-48")}
              />
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoFocus
                placeholder="https://yourstartup.com"
                aria-label="Website or API address"
                required
                className={cn(fieldClass, "min-w-64 flex-1")}
              />
              <Button variant="primary" type="submit" loading={saving}>
                Start monitoring
              </Button>
            </form>
            <ErrorNote error={addError} className="mt-3" />
            {none && <p className="mt-3 text-xs text-subtle">Checked every minute. Outages show up in your brief.</p>}
          </div>
        )}

        <ErrorNote
          error={error && isOffline(error) ? "Your websites show up here when the server is back." : (error ?? actionError)}
          action={error ? { label: "Try again", run: () => void reload() } : undefined}
        />
        {loading && !data && (
          <div className="appear-late grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading">
            {[0, 1].map((i) => (
              <div key={i} className="space-y-3 rounded-2xl bg-base-2 p-6">
                <Bone className="w-24" />
                <Bone className="w-56" />
                <Bone className="w-40" />
              </div>
            ))}
          </div>
        )}

        {monitors && monitors.length > 0 && (
          <ul className="grid gap-4 md:grid-cols-2">
            {monitors.map((m) => (
              <li key={m.id} className="group rounded-2xl bg-base-2 p-6">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5 text-base font-medium text-fg">
                      <StatusDot status={m.status} />
                      <span className="truncate">{m.name}</span>
                    </div>
                    <div className="selectable mt-0.5 truncate text-sm text-subtle">{m.url}</div>
                  </div>
                  <button onClick={() => void remove(m)} title="Stop monitoring" aria-label={`Stop monitoring ${m.name}`} className="rounded-lg p-1.5 text-subtle opacity-0 transition-opacity duration-150 hover:bg-base-3 hover:text-bad focus-visible:opacity-100 group-hover:opacity-100">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {m.hours?.some((h) => h !== null) && <Day hours={m.hours} />}
                <p className="tabular mt-3 text-sm text-muted">
                  {[
                    m.status === "up" ? "Up" : m.status === "down" ? "Down" : "Not checked yet",
                    uptimeText(m),
                    m.latency_ms !== null && `${m.latency_ms} ms`,
                    m.last_checked_at && `checked ${timeAgo(m.last_checked_at)}`,
                  ]
                    .filter(Boolean)
                    .join("  ·  ")}
                </p>
              </li>
            ))}
          </ul>
        )}
        {monitors?.some(watchedBriefly) && <p className="text-xs text-subtle">FundaOS can only check while it's open.</p>}

        {data && (
          <div>
            <div className="mb-3 mt-8">
              <CardTitle>Incidents, last 7 days</CardTitle>
            </div>
            {data.incidents.length === 0 && (
              <div className="text-sm text-subtle">{none ? "Nothing is being watched yet." : "No incidents."}</div>
            )}
            {incidentId && !data.incidents.some((i) => String(i.id) === incidentId) && <p role="status" className="mb-3 text-sm text-muted">That incident is older than 7 days, or its website isn't watched any more.</p>}
            <div className={cn(data.incidents.length > 0 && "rounded-2xl bg-base-2 p-3")}>
              {data.incidents.map((i) => {
                const open = incidentId === String(i.id);
                return (
                  <div key={i.id}>
                    <button
                      onClick={() => setParams(open ? {} : { incident: String(i.id) })}
                      aria-expanded={open}
                      className="flex w-full items-center gap-4 rounded-xl px-3 py-3 text-left transition-colors duration-150 hover:bg-base-3"
                    >
                      {i.resolved_at ? <Check aria-label="Recovered" className="h-4 w-4 shrink-0 text-subtle" /> : <StatusDot status="down" />}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-fg">
                          {i.monitor} {i.resolved_at ? "was down" : "is down"} · {duration(i)}
                        </div>
                        {!open && <div className="truncate text-xs text-subtle">{i.summary || i.cause}</div>}
                      </div>
                      <div className="shrink-0 text-xs text-subtle">
                        {new Date(i.started_at).toLocaleDateString([], { weekday: "short" })} {clock(i.started_at)}
                      </div>
                      <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-subtle transition-transform duration-150", open && "rotate-180")} />
                    </button>
                    {open && <IncidentDetail id={i.id} onClose={() => setParams({})} onExplained={() => void reload()} />}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <UndoToast label={removed && `Stopped monitoring ${removed.name}`} onUndo={putBack} />
    </div>
  );
}

/** The last 24 hours, one bar each. The numbers are in the line below it. */
function Day({ hours }: { hours: (number | null)[] }) {
  const start = Date.now() - hours.length * 3_600_000;
  const label = (n: number) => clock(new Date(start + n * 3_600_000).toISOString());
  const bad = hours.filter((h) => h).length;
  return (
    <div role="img" aria-label={`Last 24 hours: ${bad ? `down during ${bad} of them` : "no outage seen"}`} className="mt-5 flex h-7 items-end gap-[3px]">
      {hours.map((h, n) => (
        <span key={n} title={`From ${label(n)}: ${h === null ? "not watched" : h ? `down ${h} min` : "up"}`} className="flex h-full flex-1 items-end">
          <span className={cn("flex w-full items-end overflow-hidden rounded-[3px]", h === null ? "h-1 bg-base-4" : "h-full bg-[rgb(var(--good)/0.45)]")}>
            {/* As much red as it was down, and enough to see for a minute. */}
            {h ? <span className="w-full bg-bad" style={{ height: `${Math.max(35, (h / 60) * 100)}%` }} /> : null}
          </span>
        </span>
      ))}
    </div>
  );
}

function IncidentDetail({ id, onClose, onExplained }: { id: number; onClose: () => void; onExplained: () => void }) {
  const { me } = useApp();
  const aiOff = me?.server?.ai_enabled === false;
  const { data, setData, error, reload } = useAsync(`incident:${id}`, () => api.incident(id));
  // The explanation from before "Explain again". Kept with the rest of the screen, so a look elsewhere doesn't lose it.
  const beforeKey = `incident-before:${id}`;
  const before = cache.peek<string>(beforeKey);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<Error | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[role=dialog]") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function explain() {
    setExplaining(true);
    setExplainError(null);
    const old = data?.summary;
    try {
      const next = await api.explainIncident(id);
      if (old && old !== next.summary) cache.put(beforeKey, old);
      setData(next);
      onExplained();
    } catch (e) {
      setExplainError(e as Error);
    } finally {
      setExplaining(false);
    }
  }

  async function putBack() {
    if (!before) return;
    setExplainError(null);
    try {
      const next = await api.restoreIncident(id, before);
      cache.put(beforeKey, "");
      setData(next);
      onExplained();
    } catch (e) {
      setExplainError(e as Error);
    }
  }

  return (
    <div className="pb-5 pl-11 pr-3 pt-1">
      <ErrorNote error={error} action={{ label: "Try again", run: () => void reload() }} />
      {!data ? error ? null : (
        <div className="space-y-2" aria-busy="true">
          <div className="h-3 w-2/3 animate-pulse rounded bg-base-3" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-base-3" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
            Started {new Date(data.started_at).toLocaleString()} · {duration(data)}
            {data.resolved_at ? <Chip tone="good">Recovered</Chip> : <Chip tone="bad">Ongoing</Chip>}
          </div>
          <div className="mt-3 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-fg">What happened</h3>
              <p className="selectable mt-1 max-w-[60ch] text-sm leading-relaxed text-muted">{data.summary || "No explanation yet."}</p>
              {before && (
                <p role="status" className="mt-2 text-xs text-subtle">
                  New explanation.{" "}
                  <button onClick={() => void putBack()} className="text-muted underline underline-offset-4 hover:text-fg">
                    Undo
                  </button>
                </p>
              )}
              <ErrorNote error={explainError} className="mt-2" />
            </div>
            {/* Without AI there is only fixed wording, which says less than what is already here. */}
            {!(aiOff && data.summary) && (
              <Button variant="secondary" onClick={explain} loading={explaining}>
                {explaining ? "Investigating" : data.summary ? "Explain again" : "Explain"}
              </Button>
            )}
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold text-fg">Check log</h3>
          <div className="selectable overflow-hidden rounded-xl bg-base font-mono text-xs">
            {(data.log ?? []).map((l, idx) => (
              <div key={idx} className={cn("flex gap-3 px-3.5 py-1.5", !l.ok && "text-bad")}>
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
  );
}
