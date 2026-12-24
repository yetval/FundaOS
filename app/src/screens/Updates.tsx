import { CheckCircle2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bone, Button, Card, CardTitle, ErrorNote, fieldClass, PageHeader, Spinner } from "../components/ui";
import { api, isOffline, type InvestorUpdate } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useGrow } from "../lib/grow";
import { useReconnect } from "../lib/online";
import { textOf, type Typed } from "../lib/updateDrafts";
import { drafts, putUpdate, useUpdateDraft } from "../lib/updateSaver";
import { numbersMissing, numbersUsed, partsLeft, unfilled } from "../lib/updates";
import { useAsync } from "../lib/useAsync";
import { cn, parseEmails } from "../lib/utils";

const newest = (list: InvestorUpdate[]) => list.find((u) => u.status === "draft") ?? list[0] ?? null;

export default function Updates() {
  const { me } = useApp();
  const [params, setParams] = useSearchParams();
  // The card on Home shows the same list.
  const { data, error: loadError, reload } = useAsync("updates", () => api.updates());
  const updates = data?.updates ?? null;
  const [picked, setPicked] = useState<number | null>(null);
  // Always the row in the list, never a copy of it: one that was sent meanwhile must not look like a draft.
  const current = updates && (updates.find((u) => u.id === picked) ?? newest(updates));
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const started = useRef(false);

  // The one that opened stays open, also when it is sent and another draft is waiting.
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (picked === null && currentId !== null) setPicked(currentId);
  }, [picked, currentId]);

  useEffect(() => drafts.resume(), []);
  useReconnect(drafts.resume);

  async function generate() {
    setGenerating(true);
    setError(null);
    try {
      const u = await api.generateUpdate();
      setPicked(u.id);
      putUpdate(u);
      if (!cache.peek("updates")) await reload();
    } catch (e) {
      setError(e as Error);
      void reload(); // it can have worked without an answer
    } finally {
      setGenerating(false);
    }
  }

  // Asked for from Home or the command bar, which can happen while this screen is already open.
  const wanted = params.has("new");
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    setParams({}, { replace: true });
    void generate().finally(() => (started.current = false));
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pb-16">
      <PageHeader
        title="Investor update"
        actions={
          current && (
            <Button onClick={generate} disabled={generating}>
              {generating ? "Writing…" : "Start a new draft"}
            </Button>
          )
        }
      />
          <div className="mx-8">
            {updates === null && !loadError && (
              <Card className="appear-late space-y-4 p-6">
                <div aria-busy="true" aria-label="Loading" className="space-y-4">
                  <Bone className="w-24" />
                  <Bone className="w-1/2" />
                  <Bone className="w-2/3" />
                </div>
              </Card>
            )}
            {updates && updates.length > 1 && (
              <label className="mb-4 flex items-center gap-2 text-sm text-subtle">
                Version
                <select
                  value={current?.id ?? ""}
                  onChange={(e) => setPicked(Number(e.target.value))}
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
            <ErrorNote error={isOffline(loadError) ? "Your updates show up here when the server is back." : loadError} action={{ label: "Try again", run: () => void reload() }} className="mb-4" />
            <ErrorNote error={error} className="mb-4" />
            {generating && (
              <Card className="p-6">
                <div role="status" className="flex items-center gap-3 text-sm text-muted">
                  <Spinner /> Pulling this month's Stripe numbers, shipped work and customer moments…
                </div>
              </Card>
            )}
            {!generating && current && (
              <Editor key={current.id} update={current} />
            )}
            {!generating && !current && updates?.length === 0 && (
              <Card className="p-6">
                <CardTitle>This month's update</CardTitle>
                <p className="mb-5 mt-2 max-w-[60ch] text-base text-fg">FundaOS starts it with {me?.server?.demo_mode ? "the sample company's" : "your"} numbers and what shipped. The wins, the lowlights and what you need are yours to add.</p>
                <Button variant="primary" onClick={generate}>
                  Draft this month's update
                </Button>
              </Card>
            )}
          </div>
    </div>
  );
}

function Editor({ update }: { update: InvestorUpdate }) {
  const draft = useUpdateDraft(update.id);
  const { subject, body, to } = textOf(update, draft);
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const sent = update.status === "sent";
  const { valid: list, invalid } = parseEmails(to);
  const left = sent ? [] : unfilled(body);
  const ready = list.length > 0 && invalid.length === 0 && left.length === 0;
  const figures = numbersUsed(body, update.metrics || {});
  const missing = sent ? [] : numbersMissing(update.metrics || {});
  const type = (change: Partial<Typed>) => drafts.type(update, change);
  /** Saves when a field is left. Nothing happens when nothing changed. */
  const leave = () => void drafts.save(update.id);
  // A shortcut leaves the page without leaving the field, so what was typed is saved on the way out.
  useEffect(() => drafts.watch(update.id), [update.id]);
  useGrow(box, body);
  // The row with Send covers the bottom of the window, so the line being typed stops above it.
  useEffect(() => {
    const page = box.current?.closest("main");
    if (!page) return;
    page.style.scrollPaddingBottom = "6rem";
    return () => void (page.style.scrollPaddingBottom = "");
  }, []);

  const problem = draft.sendError?.message ?? (draft.save === "waiting" ? "Not saved yet. It's kept here, and saves when the server answers." : draft.save === "refused" ? `Not saved. ${draft.error?.message}` : null);
  const id = (name: string) => `update-${update.id}-${name}`;
  const label = "mb-1.5 block text-xs font-medium text-subtle";
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
    <Card className="min-w-0 p-6">
      <label htmlFor={id("subject")} className={label}>
        Subject
      </label>
      <input
        id={id("subject")}
        value={subject}
        onChange={(e) => type({ subject: e.target.value })}
        onBlur={leave}
        disabled={sent || draft.sending}
        className={cn(fieldClass, "py-2.5 text-lg font-medium")}
      />
      <label htmlFor={id("to")} className={cn(label, "mt-5")}>
        To, each in Bcc
      </label>
      <input
        id={id("to")}
        value={to}
        onChange={(e) => type({ to: e.target.value })}
        onBlur={leave}
        disabled={sent || draft.sending}
        placeholder="dana@fund.vc, alex@angel.com"
        className={fieldClass}
      />
      {!sent && invalid.length > 0 && (
        <p className="mt-1.5 text-xs text-bad">Not an email address: {invalid.join(", ")}</p>
      )}
      <label htmlFor={id("body")} className={cn(label, "mt-5")}>
        Update
      </label>
      {left.length > 0 && <p className="mb-2 text-xs text-muted">This is a template{figures.length > 0 && " with this month's numbers"}. The parts in [brackets] are yours to write, or delete.</p>}
      <textarea
        id={id("body")}
        ref={box}
        value={body}
        onChange={(e) => type({ body: e.target.value })}
        onBlur={leave}
        disabled={sent || draft.sending}
        rows={18}
        className={cn(fieldClass, "min-h-48 resize-none py-3 text-base leading-relaxed [field-sizing:content]")}
      />
      {/* Stays in view at the bottom of the window, however long the text is. */}
      <div className="sticky bottom-0 -mx-6 -mb-6 rounded-b-2xl bg-base-2 px-6 pb-6 pt-4">
        <ErrorNote error={problem} action={draft.sendError ? undefined : { label: "Try now", run: leave }} className="mb-3" />
        <div className="flex items-center gap-3">
          {!sent && !confirming && !draft.sending && (
            <span role="status" className="order-last text-xs text-subtle">
              {draft.save === "saving" ? "Saving…" : left.length ? `${partsLeft(left.length)} before it can go.` : draft.save === "saved" ? "Saved" : "Nothing sends until you confirm."}
            </span>
          )}
          {sent ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-good">
              <CheckCircle2 className="h-4 w-4" /> Sent {update.sent_at ? new Date(update.sent_at).toLocaleString() : ""}
            </span>
          ) : draft.sending ? (
            <Button variant="primary" loading>
              Sending
            </Button>
          ) : confirming ? (
            <>
              <span className="text-sm text-muted">
                Send to {list.join(", ")}?
              </span>
              <Button autoFocus onClick={() => setConfirming(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => (setConfirming(false), void drafts.send(update.id))} disabled={!ready}>
                <Send className="h-4 w-4" /> Yes, send
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => setConfirming(true)} disabled={!ready}>
              <Send className="h-4 w-4" /> Send update
            </Button>
          )}
        </div>
      </div>
    </Card>
    {(figures.length > 0 || missing.length > 0) && (
      <Card className="p-6">
        <CardTitle>Numbers used</CardTitle>
        <dl className="mt-3 space-y-2 text-sm">
          {figures.map(([name, value]) => (
            <div key={name} className="flex items-baseline justify-between gap-4">
              <dt className="text-subtle">{name}</dt>
              <dd className="tabular font-medium text-fg">{value}</dd>
            </div>
          ))}
        </dl>
        {missing.map((note) => (
          <p key={note} className="mt-3 text-xs leading-relaxed text-subtle">
            {note}
          </p>
        ))}
      </Card>
    )}
    </div>
  );
}
