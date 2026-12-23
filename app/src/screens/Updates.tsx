import { CheckCircle2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Card, Chip, ErrorNote, PageHeader, Spinner } from "../components/ui";
import { api, type InvestorUpdate } from "../lib/api";
import * as cache from "../lib/cache";
import { money, parseEmails } from "../lib/utils";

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
        title="Investor update"
        actions={
          <Button variant={current?.status === "draft" ? "secondary" : "primary"} onClick={generate} disabled={generating}>
            {generating ? "Writing…" : "Draft this month's update"}
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-base">
          <div className="mx-auto max-w-3xl px-5 py-6">
            {updates === null && (
              <div className="mb-4 h-8 w-64 animate-pulse rounded-lg bg-base-3" aria-busy="true" />
            )}
            {updates && updates.length > 1 && (
              <label className="mb-4 flex items-center gap-2 text-[13px] text-subtle">
                Version
                <select
                  value={current?.id ?? ""}
                  onChange={(e) => setCurrent(updates.find((u) => u.id === Number(e.target.value)) ?? null)}
                  className="rounded-md border border-base bg-base-2 px-2 py-1 text-[13px] text-fg outline-none focus:border-[rgb(var(--accent))]"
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
              <Card className="flex items-center gap-3 px-5 py-6 text-sm text-muted">
                <Spinner /> Pulling this month's Stripe numbers, shipped work and customer moments…
              </Card>
            )}
            {!generating && current && (
              <Editor
                key={current.id}
                update={current}
                onChange={(u) => {
                  setCurrent(u);
                  setUpdates((list) => (list ?? []).map((x) => (x.id === u.id ? u : x)));
                }}
              />
            )}
            {!generating && !current && updates?.length === 0 && (
              <Card className="px-6 py-10 text-center">
                <div className="font-medium text-fg">Your first update takes one click.</div>
                <p className="mt-1 text-[13px] text-muted">FundaOS writes it from real data: metrics, wins, lowlights and asks.</p>
              </Card>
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
  const [error, setError] = useState<Error | null>(null);
  const sent = update.status === "sent";
  const { valid: list, invalid } = parseEmails(recipients);

  async function save(): Promise<InvestorUpdate | null> {
    try {
      const u = await api.patchUpdate(update.id, { subject, body, recipients: list });
      onChange(u);
      return u;
    } catch (e) {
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
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {m.mrr !== undefined && m.mrr !== null && <Chip tone="accent">MRR {money(m.mrr, m.currency)}</Chip>}
        {m.mrr_change_pct !== undefined && m.mrr_change_pct !== null && <Chip>{m.mrr_change_pct}% w/w</Chip>}
        {m.new_customers_30d !== undefined && <Chip>{m.new_customers_30d} new customers</Chip>}
        {m.runway_months !== undefined && m.runway_months !== null && <Chip>{m.runway_months} mo runway</Chip>}
      </div>
      <input
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        onBlur={() => !sent && void save()}
        disabled={sent}
        className="w-full rounded-xl border border-base bg-base-2 px-4 py-3 text-lg font-semibold text-fg focus:outline-none"
      />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={() => !sent && void save()}
        disabled={sent}
        rows={22}
        className="mt-3 w-full resize-y rounded-xl border border-base bg-base-2 px-4 py-3 text-sm leading-relaxed text-fg focus:outline-none"
      />
      <div className="mt-3">
        <label className="text-xs font-medium text-subtle">Send to (investors are Bcc'd)</label>
        <input
          value={recipients}
          onChange={(e) => setRecipients(e.target.value)}
          onBlur={() => !sent && void save()}
          disabled={sent}
          placeholder="dana@fund.vc, alex@angel.com"
          className="mt-1 w-full rounded-xl border border-base bg-base-2 px-4 py-2.5 text-sm text-fg focus:outline-none"
        />
      </div>
      {!sent && invalid.length > 0 && (
        <p className="mt-1.5 text-xs text-bad">Not an email address: {invalid.join(", ")}</p>
      )}
      <ErrorNote error={error} className="mt-3" />
      <div className="mt-4 flex items-center justify-end gap-2">
        {sent ? (
          <span className="flex items-center gap-1.5 text-sm font-medium text-good">
            <CheckCircle2 className="h-4 w-4" /> Sent {update.sent_at ? new Date(update.sent_at).toLocaleString() : ""}
          </span>
        ) : confirming ? (
          <>
            <span className="text-sm text-muted">
              Send to {list.length} investor{list.length === 1 ? "" : "s"}?
            </span>
            <Button onClick={() => setConfirming(false)}>Cancel</Button>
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
  );
}
