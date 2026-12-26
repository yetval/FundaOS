import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Columns, Page } from "../components/page";
import { Skeleton } from "../components/rows";
import { Button, Card, Chip, ErrorNote, fieldClass, IconButton, RefreshIcon, StatusDot } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { api, isOffline, type Incident, type Monitor } from "../lib/api";
import { say } from "../lib/say";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useKeys } from "../lib/keys";
import { removedSites } from "../lib/removedSites";
import { downFirst, notCheckedSince, statusNow, uptimeText, watchedBriefly } from "../lib/uptime";
import { useAsync } from "../lib/useAsync";
import { clock, cn, timeAgo } from "../lib/utils";
import { UNDO_MS } from "../workspace/undo";
import { exact } from "../lib/fields";
import { latency, when } from "../lib/format";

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

  const down = monitors?.filter((m) => statusNow(m) === "down") ?? [];
  const unseen = monitors?.map((m) => notCheckedSince(m)).find(Boolean); // nobody has looked for a while, so "All up" would be a guess
  const last = data?.incidents.find((i) => i.resolved_at);
  const state = monitors?.length ? (down.length ? `${down.map((m) => m.name).join(" and ")} ${down.length === 1 ? "is" : "are"} down` : unseen ? unseen : monitors.some((m) => m.status === "unknown") ? "Not checked yet" : monitors.length === 1 ? "Up" : "All up") : null;
  const form = (
    <>
            <form onSubmit={add} className="flex flex-wrap items-center gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name"
                aria-label="Name"
                className={cn(fieldClass, "w-40")}
              />
              <input
                {...exact}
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
    </>
  );
  return (
    <Page
      title="Systems"
      left={
        state && (
          <span className={cn("truncate text-sm font-medium", down.length ? "text-bad" : "text-fg")}>
            {state}
            {!down.length && last && <span className="font-normal text-subtle"> · last outage {when(last.started_at)}</span>}
          </span>
        )
      }
      actions={
        data &&
        !none && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              <Plus className="h-4 w-4" /> Add website
            </Button>
            <Button size="sm" variant="ghost" onClick={checkNow} disabled={checking}>
              <RefreshIcon busy={checking} /> Check now
            </Button>
          </>
        )
      }
    >
      <Columns
        side={
          <>
            {!data && <Card title="Websites">{loading && <Skeleton row="figure" count={2} label="Loading your websites" />}</Card>}
            {downFirst(monitors ?? []).map((m) => (
              <Card
                key={m.id}
                className="group"
                title={
                  <span className="flex items-center gap-2.5">
                    <StatusDot status={statusNow(m)} />
                    <span title={m.name} className="truncate text-fg">
                      {m.name}
                    </span>
                  </span>
                }
                action={
                  <IconButton label={`Stop monitoring ${m.name}`} title="Stop monitoring" onClick={() => void remove(m)} className="opacity-0 hover:text-bad focus-visible:opacity-100 group-hover:opacity-100">
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                }
              >
                <div title={m.url} className="selectable truncate text-xs text-subtle">
                  {m.url}
                </div>
                {m.hours?.some((h) => h !== null) && <Day hours={m.hours} />}
                <p className="tabular mt-3 text-xs text-muted">
                  {notCheckedSince(m) ?? [
                    m.status === "up" ? "Up" : m.status === "down" ? "Down" : "Not checked yet",
                    uptimeText(m),
                    m.latency_ms !== null && latency(m.latency_ms),
                    m.last_checked_at && `checked ${timeAgo(m.last_checked_at)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </Card>
            ))}
            {monitors?.some(watchedBriefly) && <p className="px-6 text-xs text-subtle">FundaOS can only check while it's open.</p>}
            {none && (
              <Card title="What you get">
                <p className="text-sm text-subtle">Whether each site is up, how fast it answers, and every outage of the last 7 days.</p>
              </Card>
            )}
          </>
        }
      >
        {(adding || none) && <Card title="Watch a website">{form}</Card>}
        {(!none || actionError || incidentId || data!.incidents.length > 0) && (
          <Card title="Incidents, last 7 days">
            <ErrorNote
              error={error && isOffline(error) ? "Your websites show up here when the server is back." : (error ?? actionError)}
              action={error ? { label: "Try again", run: () => void reload() } : undefined}
              className="mb-3"
            />
            {loading && !data && <Skeleton row="entity" count={2} label="Loading incidents" />}
            {data?.incidents.length === 0 && <p className="text-sm text-subtle">{none ? "Nothing is being watched yet." : "No incidents."}</p>}
            {data && incidentId && !data.incidents.some((i) => String(i.id) === incidentId) && <p role="status" className="my-2 text-sm text-muted">That incident is older than 7 days, or its website isn't watched any more.</p>}
            {data && (
              <div className="-mx-3">
              {data.incidents.map((i) => {
                const open = incidentId === String(i.id);
                return (
                  <div key={i.id}>
                    <button
                      onClick={() => setParams(open ? {} : { incident: String(i.id) })}
                      aria-expanded={open}
                      data-row-press=""
                      className="press-fill row-hover flex min-h-[52px] w-full items-center gap-4 rounded-[10px] px-3 py-1.5 text-left transition-colors"
                    >
                      {i.resolved_at ? <Check aria-label="Recovered" className="h-4 w-4 shrink-0 text-subtle" /> : <StatusDot status="down" />}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-fg">
                          {i.monitor} {i.resolved_at ? "was down" : "is down"} · {duration(i)}
                        </div>
                        {!open && <div title={i.summary || i.cause || undefined} className="truncate text-xs text-subtle">{i.summary || i.cause}</div>}
                      </div>
                      <div className="shrink-0 text-xs text-subtle">
                        {when(i.started_at)}
                      </div>
                      <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-subtle transition-transform duration-150", open && "rotate-180")} />
                    </button>
                    {open && <IncidentDetail id={i.id} onClose={() => setParams({})} onExplained={() => void reload()} />}
                  </div>
                );
              })}
              </div>
            )}
          </Card>
        )}
      </Columns>
      <UndoToast label={removed && `Stopped monitoring ${removed.name}`} onUndo={putBack} />
    </Page>
  );
}

/** The last 24 hours, one bar each. The numbers are in the line below it. */
function Day({ hours }: { hours: (number | null)[] }) {
  const start = Date.now() - hours.length * 3_600_000;
  const label = (n: number) => clock(new Date(start + n * 3_600_000).toISOString());
  const bad = hours.filter((h) => h).length;
  return (
    <div role="img" aria-label={`Last 24 hours: ${bad ? `down during ${bad} of them` : "no outage seen"}`} className="mt-4 flex h-7 items-end gap-[3px]">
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
    <div className="pb-4 pl-11 pr-3 pt-1">
      <ErrorNote error={error} action={{ label: "Try again", run: () => void reload() }} />
      {!data ? error ? null : (
        <Skeleton row="line" count={2} label="Loading what happened" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
            Started {when(data.started_at)} · {duration(data)}
            {data.resolved_at ? <Chip tone="good">Recovered</Chip> : <Chip tone="bad">Ongoing</Chip>}
          </div>
          <div className="mt-3 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-medium text-fg">What happened</h3>
              <p className="selectable mt-1 max-w-[640px] text-sm leading-relaxed text-muted">{data.summary || "No explanation yet."}</p>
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
          <h3 className="mb-2 mt-5 text-sm font-medium text-fg">Check log</h3>
          <div className="selectable overflow-hidden rounded-xl bg-base font-mono text-xs">
            {(data.log ?? []).map((l, idx) => (
              <div key={idx} className={cn("flex gap-3 px-3.5 py-1.5", !l.ok && "text-bad")}>
                <span className="shrink-0 text-subtle">{clock(l.at)}</span>
                <span className="w-10 shrink-0">{l.status ?? "ERR"}</span>
                <span className="w-20 shrink-0 whitespace-nowrap text-right text-subtle">{l.latency_ms == null ? "—" : latency(l.latency_ms)}</span>
                <span className="min-w-0 flex-1 truncate">{l.error ?? "ok"}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
