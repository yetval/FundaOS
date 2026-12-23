import { AnimatePresence, motion } from "framer-motion";
import { Archive, CheckCircle2, Inbox, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, isOffline, type EmailFull, type EmailSummary, type Lane } from "../../lib/api";
import { useApp } from "../../lib/app";
import { factsFor, looksLikeBug } from "../../lib/day";
import { fetchEmail, keepEmail, peekEmail, saveDraft } from "../../lib/inbox";
import { useReconnect } from "../../lib/online";
import { whenLabel } from "../../lib/snooze";
import { useAsync } from "../../lib/useAsync";
import { cn, modKey, openExternal, timeAgo } from "../../lib/utils";
import { isDesktop } from "../../workspace/catalog";
import { fixChanges, fixFor } from "../../workspace/fix";
import { Bone, Button, Chip, ErrorNote, Spinner } from "../ui";
import EmailBody, { MailText } from "./EmailBody";
import FixButton from "./FixButton";
import RewriteBar, { type RewriteKind } from "./RewriteBar";
import SnoozeButton from "./SnoozeButton";

const LANE_LABEL: Record<Lane, string> = { urgent: "Urgent", reply: "Reply", fyi: "FYI" };

/** Same shape as an open email, so nothing jumps when it arrives. */
export function EmailSkeleton() {
  return (
    <div className="appear-late mx-auto max-w-3xl px-6 py-6" aria-busy="true" aria-label="Opening the email">
      <Bone className="h-5 w-1/2" />
      <Bone className="mt-3 w-1/3" />
      <div className="mt-9 space-y-2.5">
        <Bone className="w-full" />
        <Bone className="w-11/12" />
        <Bone className="w-1/4" />
      </div>
    </div>
  );
}

/** The server's stand-in reply. See _plain_draft in api/app/services/inbox.py. */
const FIXED_WORDING = "Thanks for reaching out. I'm on it and will get back to you shortly.";

let lastSent = 0;

interface Props {
  id: string;
  aiEnabled: boolean;
  /** Opened to answer it, so the reply box is ready to type in. */
  reply?: boolean;
  snoozing: boolean;
  setSnoozing: (open: boolean) => void;
  onDone: (email: EmailSummary) => void;
  onSnooze: (email: EmailSummary, at: Date) => void;
  onReturn: (email: EmailSummary) => void;
  onSent: () => void;
  /** A send that failed after the founder had moved on to another email. */
  onSendFailed: (error: Error) => void;
}

export default function EmailDetail({ id, aiEnabled, reply = false, snoozing, setSnoozing, onDone, onSnooze, onReturn, onSent, onSendFailed }: Props) {
  const [email, setEmailState] = useState<EmailFull | null>(() => peekEmail(id));
  const [draft, setDraft] = useState(() => peekEmail(id)?.draft || "");
  const [drafting, setDrafting] = useState(false);
  const [drafts, setDrafts] = useState(0);
  const [rewriting, setRewriting] = useState(false);
  // What the last rewrite or redraft replaced. Undo swaps the two, so neither text is ever lost.
  const [other, setOther] = useState<{ text: string; undone: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { me, chatOpen, commandOpen } = useApp();
  const meetings = useAsync("meetings", () => api.meetingsToday());
  const metrics = useAsync("metrics", () => api.metrics());

  const fix = isDesktop() ? fixFor(id) : null;

  // Keep what the founder typed when they leave the email. `saved` is the text the server has.
  const saved = useRef(draft);
  const typed = useRef(draft);
  typed.current = draft;
  const latest = useRef(email);
  const setEmail = useCallback((e: EmailFull) => {
    latest.current = e;
    keepEmail(e);
    setEmailState(e);
  }, []);
  const done = useRef(false);
  const keep = useCallback(async () => {
    if (done.current || typed.current === saved.current) return;
    const before = saved.current;
    saved.current = typed.current;
    // Its status may have changed since it was opened, and the kept copy knows.
    const kept = peekEmail(id) ?? latest.current;
    if (kept) keepEmail({ ...kept, draft: typed.current });
    await saveDraft(id, typed.current).catch(() => {
      saved.current = before; // not saved, so the next chance tries again
    });
  }, [id]);

  const mounted = useRef(true);
  const rewrites = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      rewrites.current++;
      void keep();
    };
  }, [keep]);

  const replaceText = useCallback((text: string) => {
    typed.current = text;
    setDraft(text);
  }, []);

  const generate = useCallback(async (withFix = false) => {
    setDrafting(true);
    setError(null);
    setNote("");
    try {
      await keep();
      const start = withFix ? fixFor(id) : null;
      const changes = start ? await fixChanges(start) : undefined;
      if (changes && !changes.files.length && !changes.commits.length) {
        throw new Error(`Nothing has changed in ${start!.cwd} yet. Finish the fix in the terminal first.`);
      }
      const before = typed.current;
      const e = await api.draft(id, changes);
      if (!mounted.current) return;
      saved.current = e.draft || "";
      if (typed.current !== before) {
        setNote("You edited the reply, so the new draft was left out.");
        void keep();
        return;
      }
      setDrafts((n) => n + 1);
      setEmail(e);
      replaceText(e.draft || "");
      setOther(before.trim() && before !== e.draft ? { text: before, undone: false } : null);
    } catch (err) {
      setError(err as Error);
    } finally {
      setDrafting(false);
    }
  }, [id, keep, replaceText, setEmail]);

  function stopRewrite(why = "") {
    rewrites.current++;
    setRewriting(false);
    setNote(why);
  }

  /** Rewords what is in the box now. Any edit, or leaving the email, makes the answer too late to use. */
  async function rewrite(how: RewriteKind, instruction?: string): Promise<boolean> {
    const before = typed.current;
    if (!before.trim() || drafting || rewriting || sending || sent) return false;
    const mine = ++rewrites.current;
    setRewriting(true);
    setError(null);
    setNote("");
    try {
      const { text } = await api.rewrite(id, before, how, instruction);
      if (rewrites.current !== mine || typed.current !== before) return false;
      if (text === before) {
        setNote("The AI had nothing to change.");
        return true;
      }
      replaceText(text);
      setOther({ text: before, undone: false });
      void keep();
      return true;
    } catch (err) {
      if (rewrites.current === mine) setError(isOffline(err as Error) ? new Error("Your server can't be reached, so your text was kept.") : (err as Error));
      return false;
    } finally {
      if (rewrites.current === mine) setRewriting(false);
    }
  }

  function swap() {
    if (!other) return;
    const now = typed.current;
    replaceText(other.text);
    setOther({ text: now, undone: !other.undone });
    setNote("");
    void keep();
  }

  const [tries, setTries] = useState(0);
  useReconnect(() => {
    setError((e) => (isOffline(e) ? null : e));
    setTries((n) => n + 1);
  });

  useEffect(() => {
    const before = saved.current;
    let open = true;
    fetchEmail(id)
      .then((e) => {
        // The email was closed, and may have been opened again and typed in since.
        if (!open) return;
        // Typing started before this arrived, so what is on screen is newer.
        if (saved.current !== before || typed.current !== before) return;
        saved.current = e.draft || "";
        setEmail(e);
        setDraft(e.draft || "");
        const waiting = (e.status === "new" || e.status === "drafted") && !e.snoozed;
        if (!e.draft && aiEnabled && e.lane !== "fyi" && waiting) void generate();
      })
      .catch((err) => setError(err as Error));
    return () => {
      open = false;
    };
  }, [id, aiEnabled, generate, setEmail, tries]);

  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  const failedRef = useRef(onSendFailed);
  failedRef.current = onSendFailed;
  const send = useCallback(async () => {
    if (!draft.trim() || drafting || rewriting || sending || sent || !email || email.status === "sent") return;
    setSending(true);
    setError(null);
    try {
      done.current = true;
      await api.send(id, draft);
      setSent(true);
      lastSent = Date.now();
      setTimeout(() => sentRef.current(), 700);
    } catch (err) {
      done.current = false;
      if (mounted.current) setError(err as Error);
      else {
        void keep(); // leaving the email skipped this, because the reply looked sent
        failedRef.current(new Error(`Your reply to ${email.from_name || email.from_email} wasn't sent. ${(err as Error).message}`));
      }
    } finally {
      setSending(false);
    }
  }, [draft, drafting, rewriting, email, id, keep, sending, sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // ⌘↵ in the ask window, the command bar, a one-line field or on a button above the email must not send the email behind it.
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !chatOpen && !commandOpen && !(e.target instanceof HTMLInputElement) && !(e.target as HTMLElement).closest?.("[data-email-tools]")) {
        e.preventDefault();
        // After a send the next email opens by itself. A held or second press was meant for the last one.
        if (e.repeat || Date.now() - lastSent < 1700) return;
        void send();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, chatOpen, commandOpen]);

  const here = Boolean(email);
  useEffect(() => {
    if (reply && here) document.getElementById("reply")?.focus();
  }, [reply, here]);

  if (!email) {
    return error ? <ErrorNote error={error} className="m-8" /> : <EmailSkeleton />;
  }

  const answered = email.status === "sent";
  const isDone = email.status === "archived";
  const investors = me?.investor_emails ?? [];
  const facts = factsFor(email, { meetings: meetings.data?.events ?? [], metrics: metrics.data ?? null, investors, now: new Date() });
  const bug = looksLikeBug(email);
  // Without an AI key the server answers with one fixed sentence. It must not pass for a written reply.
  const template = !aiEnabled && draft.includes(FIXED_WORDING);

  return (
    <div className="mx-auto max-w-3xl px-8 py-7">
      <div className="flex flex-wrap items-start justify-end gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h2 id="email-title" tabIndex={-1} className="text-2xl font-medium tracking-[-0.025em] text-fg outline-none [overflow-wrap:anywhere]">{email.subject || "(no subject)"}</h2>
          <div className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            {email.from_name} <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
          </div>
          {email.reply_to && <div className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">Your reply goes to {email.reply_to}</div>}
        </div>
        <div data-email-tools className="flex items-center gap-1">
          {email.lane !== "fyi" && <FixButton email={email} quiet={!bug} />}
          {(isDone || email.snoozed) && (
            <Button variant="ghost" onClick={() => onReturn(email)} title="Move back to the inbox (U)">
              <Inbox className="h-4 w-4" /> Move to inbox
            </Button>
          )}
          {!answered && !isDone && <SnoozeButton open={snoozing} setOpen={setSnoozing} onSnooze={(at) => onSnooze(email, at)} />}
          {!answered && !isDone && (
            <Button variant="ghost" onClick={() => onDone(email)} title="Mark done (E)">
              <Archive className="h-4 w-4" /> Done
            </Button>
          )}
        </div>
      </div>
      {(email.reason || email.snoozed_until) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-subtle">
          {email.lane && <Chip tone={email.lane === "urgent" ? "accent" : "default"}>{LANE_LABEL[email.lane]}</Chip>}
          {email.snoozed_until && <Chip tone="accent">{email.snoozed ? `Snoozed until ${whenLabel(email.snoozed_until)}` : "Back from snooze"}</Chip>}
          {email.reason}
        </div>
      )}
      {facts.length > 0 && (
        <dl aria-label="What your other tools know" className="mt-5 flex flex-wrap gap-2">
          {facts.map((f) => (
            <div key={f.kind} className="relative min-w-0 rounded-xl bg-base-3 px-3.5 py-2.5 has-[button:hover]:bg-base-4">
              <dt className="tabular text-sm font-medium text-fg">
                {f.url ? (
                  <button onClick={() => void openExternal(f.url!)} title="Opens in your browser" className="after:absolute after:inset-0 after:rounded-xl">
                    {f.value}
                  </button>
                ) : (
                  f.value
                )}
              </dt>
              <dd className="max-w-64 truncate text-xs text-subtle" title={f.note}>
                {f.note}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <EmailBody body={email.body || email.snippet || ""} className="mt-6" />

      {answered ? (
        <section aria-label="Your reply" className="mt-6 rounded-lg border border-base bg-base-2">
          <div className="flex items-center gap-2 border-b border-base px-4 py-2.5 text-sm">
            <CheckCircle2 className="h-4 w-4 text-good" />
            <span className="font-medium text-fg">You replied</span>
            {email.sent_at && <span className="text-xs text-subtle">{whenLabel(email.sent_at)}</span>}
          </div>
          <div className="selectable whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed text-fg [overflow-wrap:anywhere]">
            <MailText text={email.draft || ""} />
          </div>
        </section>
      ) : (
        <div className="mt-7 rounded-xl bg-base-3 ring-[rgb(var(--fg-3)/0.6)] focus-within:ring-1">
          <div className="flex items-center gap-2 px-4 pt-3">
            <span className="text-sm text-subtle">Reply</span>
            <div className="flex flex-1 flex-wrap gap-1">
              {email.draft_sources.map((s) => (
                <Chip key={s} tone="accent">
                  {s}
                </Chip>
              ))}
              {template && <Chip>Template, not written for this email</Chip>}
              {!template && !aiEnabled && email.draft_sources.length > 0 && <Chip>Fixed wording, live numbers</Chip>}
            </div>
            {!sent && fix && (
              <Button
                variant="secondary"
                className="bg-base-4 px-2.5 py-1 text-xs"
                onClick={() => void generate(true)}
                disabled={drafting || rewriting || sending}
                title={`Sends what changed in ${fix.cwd} to your FundaOS server to write the reply`}
              >
                Reply with the fix
              </Button>
            )}
            {!sent && (
              <Button
                variant={draft || fix ? "ghost" : "secondary"}
                className="bg-base-4 px-2.5 py-1 text-xs"
                data-draft
                title="Draft a reply (D)"
                onClick={() => void generate()}
                disabled={drafting || rewriting || sending}
              >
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
              id="reply"
              key={drafts}
              aria-label="Your reply"
              onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (rewriting) stopRewrite("You edited the reply, so the rewrite was stopped.");
              }}
              onBlur={() => void keep()}
              readOnly={sending || sent}
              maxLength={20000}
              rows={7}
              placeholder="Write a reply…"
              className={cn("block w-full resize-y bg-transparent px-4 py-3 text-sm leading-relaxed text-fg placeholder:text-subtle focus:outline-none", drafts > 0 && "appear")}
            />
          )}
          <RewriteBar
            off={!aiEnabled}
            disabled={!draft.trim() || drafting || sending || sent}
            busy={rewriting}
            onRun={rewrite}
            onStop={() => stopRewrite()}
            swap={other && { label: other.undone ? "Redo" : "Undo", run: swap }}
          />
          {/* Stays on screen in a small window, so Send, "Sent" and any problem are always in view. */}
          <div className="sticky bottom-0 rounded-b-xl bg-base-3">
            <ErrorNote error={error} className="mx-4 mb-3" />
            <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-1">
              <span role="status" className="text-xs text-subtle">
                {note || (sent ? "" : "Nothing sends until you press Send.")}
              </span>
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
                  <Button key="send" variant="primary" className="disabled:bg-base-4" onClick={send} loading={sending} disabled={drafting || rewriting || !draft.trim()}>
                    <Send className="h-4 w-4" /> Send <kbd className="ml-1 text-2xs opacity-70">{modKey}↵</kbd>
                  </Button>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
