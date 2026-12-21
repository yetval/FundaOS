import { AnimatePresence, motion } from "framer-motion";
import { Archive, CheckCircle2, Inbox as InboxIcon, RefreshCw, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Chip, ErrorNote, PageHeader, Spinner } from "../components/ui";
import { api, ApiError, type EmailFull, type EmailSummary, type Lane } from "../lib/api";
import { useApp } from "../lib/app";
import { cn, modKey, timeAgo } from "../lib/utils";

const LANES: { id: Lane; label: string; hint: string }[] = [
  { id: "urgent", label: "Urgent", hint: "Needs you today" },
  { id: "reply", label: "Reply", hint: "A person is waiting" },
  { id: "fyi", label: "FYI", hint: "No reply needed" },
];

export default function Inbox() {
  const { me } = useApp();
  const [params, setParams] = useSearchParams();
  const [emails, setEmails] = useState<EmailSummary[] | null>(null);
  const [lane, setLane] = useState<Lane>("urgent");
  const [error, setError] = useState<Error | null>(null);
  const [syncing, setSyncing] = useState(false);
  const selectedId = params.get("id");

  const load = useCallback(async () => {
    try {
      const r = await api.inbox();
      setEmails(r.emails);
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }, []);

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      await api.syncInbox();
      await load();
    } catch (e) {
      setError(e as Error);
    } finally {
      setSyncing(false);
    }
  }, [load]);

  useEffect(() => {
    void load().then(() => sync());
  }, [load, sync]);

  const counts = useMemo(() => {
    const c: Record<Lane, number> = { urgent: 0, reply: 0, fyi: 0 };
    for (const e of emails ?? []) if (e.lane) c[e.lane] += 1;
    return c;
  }, [emails]);

  // When opening a specific email (from the brief), switch to its lane.
  useEffect(() => {
    const e = emails?.find((x) => x.id === selectedId);
    if (e?.lane && e.lane !== lane) setLane(e.lane);
  }, [selectedId, emails]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = (emails ?? []).filter((e) => e.lane === lane);

  function select(id: string | null) {
    setParams(id ? { id } : {}, { replace: true });
  }

  function onDone(id: string) {
    const idx = visible.findIndex((e) => e.id === id);
    const next = visible[idx + 1] ?? visible[idx - 1];
    setEmails((list) => (list ?? []).filter((e) => e.id !== id));
    select(next && next.id !== id ? next.id : null);
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Inbox"
        subtitle={me?.server?.ai_enabled ? "Triaged by urgency, with replies drafted from your Stripe and GitHub context." : "Triaged by simple rules. Add an AI API key on the server for AI triage and drafts."}
        actions={
          <Button onClick={sync} disabled={syncing}>
            <RefreshCw className={cn("h-4 w-4", syncing && "animate-spin")} /> {syncing ? "Syncing…" : "Sync"}
          </Button>
        }
      />
      <div className="flex gap-2 px-8 pb-4">
        {LANES.map((l) => (
          <button
            key={l.id}
            onClick={() => setLane(l.id)}
            className={cn(
              "flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition-colors",
              lane === l.id ? "border-accent/50 bg-accent-soft text-accent" : "border-base text-muted hover:text-base",
            )}
            title={l.hint}
          >
            {l.label}
            <span className="text-xs tabular-nums opacity-70">{counts[l.id]}</span>
          </button>
        ))}
      </div>
      {error && (
        <div className="px-8 pb-3">
          <ErrorNote error={error instanceof ApiError && error.code === "not_connected" ? "Gmail isn't connected yet. Connect it in Settings." : error} />
        </div>
      )}

      <div className="flex min-h-0 flex-1 border-t border-base">
        <div className="w-[360px] shrink-0 overflow-y-auto border-r border-base">
          {emails === null && (
            <div className="flex justify-center p-8">
              <Spinner />
            </div>
          )}
          {emails !== null && visible.length === 0 && (
            <div className="p-8 text-center text-sm text-subtle">Nothing here. Nice.</div>
          )}
          {visible.map((e) => (
            <button
              key={e.id}
              onClick={() => select(e.id)}
              className={cn(
                "block w-full border-b border-base px-5 py-3.5 text-left transition-colors",
                selectedId === e.id ? "bg-accent-soft" : "hover:bg-base-2",
              )}
            >
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-sm font-semibold text-base">{e.from_name || e.from_email}</span>
                <span className="shrink-0 text-[11px] text-subtle">{timeAgo(e.received_at)}</span>
              </div>
              <div className="mt-0.5 truncate text-sm text-muted">{e.subject}</div>
              <div className="mt-1 line-clamp-2 text-xs text-subtle">{e.summary || e.snippet}</div>
              {e.has_draft && (
                <div className="mt-1.5">
                  <Chip tone="accent">
                    <Sparkles className="h-3 w-3" /> Draft ready
                  </Chip>
                </div>
              )}
            </button>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto">
          {selectedId && emails?.some((e) => e.id === selectedId) ? (
            <EmailDetail key={selectedId} id={selectedId} aiEnabled={Boolean(me?.server?.ai_enabled)} onDone={onDone} />
          ) : selectedId && (emails === null || syncing) ? (
            <div className="flex justify-center p-10">
              <Spinner />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-subtle">
              <InboxIcon className="h-8 w-8" />
              <div className="text-sm">Pick an email</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmailDetail({ id, aiEnabled, onDone }: { id: string; aiEnabled: boolean; onDone: (id: string) => void }) {
  const [email, setEmail] = useState<EmailFull | null>(null);
  const [draft, setDraft] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const generate = useCallback(async () => {
    setDrafting(true);
    setError(null);
    try {
      const e = await api.draft(id);
      setEmail(e);
      setDraft(e.draft || "");
    } catch (err) {
      setError(err as Error);
    } finally {
      setDrafting(false);
    }
  }, [id]);

  useEffect(() => {
    api
      .email(id)
      .then((e) => {
        setEmail(e);
        setDraft(e.draft || "");
        if (!e.draft && aiEnabled && e.lane !== "fyi" && e.status !== "sent") void generate();
      })
      .catch((err) => setError(err as Error));
  }, [id, aiEnabled, generate]);

  const send = useCallback(async () => {
    if (!draft.trim() || sending || sent) return;
    setSending(true);
    setError(null);
    try {
      await api.send(id, draft);
      setSent(true);
      setTimeout(() => onDone(id), 900);
    } catch (err) {
      setError(err as Error);
    } finally {
      setSending(false);
    }
  }, [draft, id, onDone, sending, sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void send();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send]);

  async function archive() {
    await api.patchEmail(id, { status: "archived" }).catch(() => undefined);
    onDone(id);
  }

  if (!email) {
    return <div className="flex justify-center p-10">{error ? <ErrorNote error={error} /> : <Spinner />}</div>;
  }

  return (
    <div className="mx-auto max-w-3xl px-8 py-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold text-base">{email.subject}</h2>
          <div className="mt-1 text-sm text-muted">
            {email.from_name} <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
          </div>
        </div>
        <Button variant="ghost" onClick={archive} title="Archive">
          <Archive className="h-4 w-4" /> Done
        </Button>
      </div>
      {email.reason && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-subtle">
          <Chip tone={email.lane === "urgent" ? "accent" : "default"}>{email.lane}</Chip>
          {email.reason}
        </div>
      )}
      <div className="selectable mt-5 whitespace-pre-wrap rounded-2xl border border-base bg-base-2 px-5 py-4 text-sm leading-relaxed text-base">
        {email.body || email.snippet}
      </div>

      <div className="mt-6 rounded-2xl border border-accent/40 bg-base-2">
        <div className="flex items-center gap-2 border-b border-base px-4 py-2.5">
          <Sparkles className="h-4 w-4 text-accent" />
          <span className="text-sm font-medium text-base">Reply</span>
          <div className="flex flex-1 flex-wrap gap-1">
            {email.draft_sources.map((s) => (
              <Chip key={s} tone="accent">
                {s}
              </Chip>
            ))}
          </div>
          {!sent && (
            <Button variant="ghost" className="px-2 py-1 text-xs" onClick={generate} disabled={drafting}>
              {drafting ? "Drafting…" : draft ? "Redraft" : "Draft"}
            </Button>
          )}
        </div>
        {drafting && !draft ? (
          <div className="flex items-center gap-2 px-4 py-6 text-sm text-subtle">
            <Spinner /> Checking Stripe and GitHub, then drafting…
          </div>
        ) : (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={10}
            placeholder="Write a reply…"
            className="block w-full resize-y bg-transparent px-4 py-3 text-sm leading-relaxed text-base placeholder:text-subtle focus:outline-none"
          />
        )}
        <div className="flex items-center justify-between border-t border-base px-4 py-2.5">
          <span className="text-xs text-subtle">Nothing sends until you press Send.</span>
          <AnimatePresence mode="wait">
            {sent ? (
              <motion.span
                key="sent"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex items-center gap-1.5 text-sm font-medium text-good"
              >
                <CheckCircle2 className="h-4 w-4" /> Sent
              </motion.span>
            ) : (
              <Button key="send" variant="primary" onClick={send} loading={sending} disabled={!draft.trim()}>
                <Send className="h-4 w-4" /> Send <kbd className="ml-1 text-[10px] opacity-70">{modKey}↵</kbd>
              </Button>
            )}
          </AnimatePresence>
        </div>
      </div>
      <ErrorNote error={error} className="mt-3" />
    </div>
  );
}
