import { CheckCircle2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, ErrorNote, fieldClass, PageHeader, Spinner } from "../components/ui";
import { api, type InvestorUpdate } from "../lib/api";
import * as cache from "../lib/cache";
import { monthsText } from "../lib/runway";
import { cn, money, parseEmails } from "../lib/utils";

type Saved = { updates: InvestorUpdate[] };

const newest = (list: InvestorUpdate[]) => list.find((u) => u.status === "draft") ?? list[0] ?? null;

export default function Updates() {
  const [params, setParams] = useSearchParams();
  const [updates, setUpdates] = useState<InvestorUpdate[] | null>(() => cache.peek<Saved>("updates")?.updates ?? null);
  const [current, setCurrent] = useState<InvestorUpdate | null>(() => (updates ? newest(updates) : null));
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const started = useRef(false);

  async function load() {
    try {
      const r = await cache.load("updates", () => api.updates(), true);
      setUpdates(r.updates);
      setCurrent((c) => c ?? newest(r.updates));
    } catch (e) {
      setError(e as Error);
    }
  }

  async function generate() {
    setGenerating(true);
    setError(null);
    try {
      const u = await api.generateUpdate();
      setCurrent(u);
      setUpdates((list) => [u, ...(list ?? [])]);
    } catch (e) {
      setError(e as Error);
    } finally {
      setGenerating(false);
    }
  }

  useEffect(() => void load(), []);

  // The panel on Home shows the same list.
  useEffect(() => {
    if (updates) cache.put<Saved>("updates", { updates });
  }, [updates]);

  // Asked for from Home or the command bar, which can happen while this screen is already open.
  const wanted = params.has("new");
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    setParams({}, { replace: true });
    void generate().finally(() => (started.current = false));
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        className="max-w-5xl"
        title="Investor update"
        actions={
          <Button variant={current ? "secondary" : "primary"} onClick={generate} disabled={generating}>
            {generating ? "Writing…" : current ? "Start a new draft" : "Draft this month's update"}
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="max-w-5xl px-8 py-7">
            {updates === null && (
              <div className="mb-4 h-8 w-64 animate-pulse rounded-lg bg-base-3" aria-busy="true" />
            )}
            {updates && updates.length > 1 && (
              <label className="mb-4 flex items-center gap-2 text-sm text-subtle">
                Version
                <select
                  value={current?.id ?? ""}
                  onChange={(e) => setCurrent(updates.find((u) => u.id === Number(e.target.value)) ?? null)}
                  className={cn(fieldClass, "bg-base-2", "w-auto py-1.5")}
                >
                  {updates.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.period} · {u.status === "sent" ? "sent" : "draft"} · {new Date(u.created_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ErrorNote error={error} className="mb-4" />
            {generating && (
              <div role="status" className="flex items-center gap-3 py-6 text-sm text-muted">
                <Spinner /> Pulling this month's Stripe numbers, shipped work and customer moments…
              </div>
            )}
            {!generating && current && (
              <Editor
                key={current.id}
                update={current}
                onChange={(u) => {
                  // A save can land after another version was opened.
                  setCurrent((now) => (now?.id === u.id ? u : now));
                  setUpdates((list) => (list ?? []).map((x) => (x.id === u.id ? u : x)));
                }}
              />
            )}
            {!generating && !current && updates?.length === 0 && (
              <div>
                <h2 className="text-lg font-medium tracking-[-0.01em] text-fg">Your first update takes one click.</h2>
                <p className="mt-1 text-sm text-muted">FundaOS fills in your real numbers and what shipped. The wins, the lowlights and what you need are yours to add.</p>
              </div>
            )}
          </div>
      </div>
    </div>
  );
}

function Editor({ update, onChange }: { update: InvestorUpdate; onChange: (u: InvestorUpdate) => void }) {
  const [subject, setSubject] = useState(update.subject);
  const [body, setBody] = useState(update.body);
  const [recipients, setRecipients] = useState(update.recipients.join(", "));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"" | "Saving…" | "Saved">("");
  const [error, setError] = useState<Error | null>(null);
  const sent = update.status === "sent";
  const { valid: list, invalid } = parseEmails(recipients);

  /** Saves when a field is left, and says so. Nothing to say when nothing changed. */
  function leave() {
    if (!sent && (subject !== update.subject || body !== update.body || list.join() !== update.recipients.join())) void save();
  }

  // A shortcut leaves the page without leaving the field, so what was typed is saved on the way out.
  const typed = useRef({ update, subject, body, list, sent });
  typed.current = { update, subject, body, list, sent };
  useEffect(
    () => () => {
      const { update: u, subject: s, body: b, list: to, sent: gone } = typed.current;
      if (gone || (s === u.subject && b === u.body && to.join() === u.recipients.join())) return;
      void api.patchUpdate(u.id, { subject: s, body: b, recipients: to }).then(
        (saved) => cache.put<Saved>("updates", { updates: (cache.peek<Saved>("updates")?.updates ?? []).map((x) => (x.id === saved.id ? saved : x)) }),
        () => undefined,
      );
    },
    [],
  );

  async function save(): Promise<InvestorUpdate | null> {
    setState("Saving…");
    try {
      const u = await api.patchUpdate(update.id, { subject, body, recipients: list });
      onChange(u);
      setState("Saved");
      setError(null);
      return u;
    } catch (e) {
      setState("");
      setError(e as Error);
      return null;
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    const saved = await save();
    if (saved) {
      try {
        onChange(await api.sendUpdate(update.id));
      } catch (e) {
        setError(e as Error);
      }
    }
    setConfirming(false);
    setBusy(false);
  }

  const m = update.metrics || {};
  const change = m.mrr_change_pct;
  const figures: [string, string][] = [];
  if (m.mrr != null) figures.push(["MRR", money(m.mrr, m.currency)]);
  if (change != null) figures.push(["This week", `${change > 0 ? "+" : ""}${change}%`]);
  if (m.new_customers_30d !== undefined) figures.push(["New customers, 30 days", String(m.new_customers_30d)]);
  if (m.runway_months != null) figures.push(["Runway", monthsText(m.runway_months)]);
  const id = (name: string) => `update-${update.id}-${name}`;
  const label = "mb-1.5 block text-xs font-medium text-subtle";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_14rem] items-start gap-x-12">
    <div className="min-w-0">
      <label htmlFor={id("subject")} className={label}>
        Subject
      </label>
      <input
        id={id("subject")}
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        onBlur={leave}
        disabled={sent}
        className={cn(fieldClass, "bg-base-2", "py-2.5 text-lg font-medium")}
      />
      <label htmlFor={id("to")} className={cn(label, "mt-5")}>
        To, each in Bcc
      </label>
      <input
        id={id("to")}
        value={recipients}
        onChange={(e) => setRecipients(e.target.value)}
        onBlur={leave}
        disabled={sent}
        placeholder="dana@fund.vc, alex@angel.com"
        className={cn(fieldClass, "bg-base-2")}
      />
      {!sent && invalid.length > 0 && (
        <p className="mt-1.5 text-xs text-bad">Not an email address: {invalid.join(", ")}</p>
      )}
      <label htmlFor={id("body")} className={cn(label, "mt-5")}>
        Update
      </label>
      <textarea
        id={id("body")}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={leave}
        disabled={sent}
        rows={14}
        className={cn(fieldClass, "bg-base-2", "resize-y px-4 py-3 text-base leading-relaxed")}
      />
      <ErrorNote error={error} className="mt-3" />
      <div className="mt-4 flex items-center gap-3">
        {!sent && !confirming && (
          <span role="status" className="order-last text-xs text-subtle">
            {state || "Nothing sends until you confirm."}
          </span>
        )}
        {sent ? (
          <span className="flex items-center gap-1.5 text-sm font-medium text-good">
            <CheckCircle2 className="h-4 w-4" /> Sent {update.sent_at ? new Date(update.sent_at).toLocaleString() : ""}
          </span>
        ) : confirming ? (
          <>
            <span className="text-sm text-muted">
              Send to {list.length} investor{list.length === 1 ? "" : "s"}?
            </span>
            <Button autoFocus onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="primary" onClick={send} loading={busy} disabled={list.length === 0 || invalid.length > 0}>
              <Send className="h-4 w-4" /> Yes, send
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => setConfirming(true)} disabled={list.length === 0 || invalid.length > 0}>
            <Send className="h-4 w-4" /> Send update
          </Button>
        )}
      </div>
    </div>
    {figures.length > 0 && (
      <aside aria-label="Numbers in this update">
        <h2 className="text-sm text-subtle">Numbers used</h2>
        <dl className="mt-3 space-y-4">
          {figures.map(([name, value]) => (
            <div key={name}>
              <dt className="text-xs text-subtle">{name}</dt>
              <dd className="tabular text-xl font-medium tracking-[-0.02em] text-fg">{value}</dd>
            </div>
          ))}
        </dl>
      </aside>
    )}
    </div>
  );
}
