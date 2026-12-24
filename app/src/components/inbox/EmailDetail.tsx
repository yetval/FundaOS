import { AnimatePresence, motion } from "framer-motion";
import { Archive, CheckCircle2, Inbox, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isOffline, type EmailFull, type EmailSummary, type Lane } from "../../lib/api";
import { useApp } from "../../lib/app";
import { factsFor, looksLikeBug } from "../../lib/day";
import { autosaveIn, draftLabels, mayHaveGone, sendProblem, sourcesAfter } from "../../lib/drafts";
import { dropDraft, fetchEmail, keepEmail, peekEmail, saveDraft, settleDraft, useDraftState } from "../../lib/inbox";
import { isTyping } from "../../lib/keys";
import { dismiss, notify } from "../../lib/notices";
import { useReconnect } from "../../lib/online";
import { whenLabel } from "../../lib/snooze";
import { useAsync } from "../../lib/useAsync";
import { cn, modKey, openExternal, timeAgo } from "../../lib/utils";
import { isDesktop } from "../../workspace/catalog";
import { fixChanges, fixFor } from "../../workspace/fix";
import { Bone, Button, Chip, Spinner } from "../ui";
import EmailBody, { MailText } from "./EmailBody";
import FixButton from "./FixButton";
import { focusReply } from "./focusReply";
import Problem from "./Problem";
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
}

export default function EmailDetail({ id, aiEnabled, reply = false, snoozing, setSnoozing, onDone, onSnooze, onReturn, onSent }: Props) {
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
  const [error, setErrorState] = useState<{ error: Error; retry?: () => void } | null>(null);
  const setError = useCallback((error: Error | null, retry?: () => void) => setErrorState(error && { error, retry }), []);
  const { me, chatOpen, commandOpen } = useApp();
  const meetings = useAsync("meetings", () => api.meetingsToday());
  const metrics = useAsync("metrics", () => api.metrics());
  const issues = useAsync("issues", () => api.issues());

  const fix = isDesktop() ? fixFor(id) : null;

  // Keep what the founder typed when they leave the email. `saved` is the text last handed over to be saved.
  const saved = useRef(draft);
  const typed = useRef(draft);
  typed.current = draft;
  const latest = useRef(email);
  // What each text was made from. A text that isn't in here is the founder's own.
  const madeFrom = useRef(new Map<string, string[]>(email?.draft ? [[email.draft, email.draft_sources]] : []));
  const sourcesOf = (text: string) => madeFrom.current.get(text) ?? [];
  const setEmail = useCallback((e: EmailFull) => {
    latest.current = e;
    if (e.draft) madeFrom.current.set(e.draft, e.draft_sources);
    keepEmail(e);
    setEmailState(e);
  }, []);
  const done = useRef(false);
  const unsavedSince = useRef(0);
  const keep = useCallback(() => {
    if (done.current || typed.current === saved.current) return;
    const text = typed.current;
    saved.current = text;
    unsavedSince.current = 0;
    const draft_sources = madeFrom.current.get(text) ?? [];
    // Its status may have changed since it was opened, and the kept copy knows.
    const kept = peekEmail(id) ?? latest.current;
    if (kept) keepEmail({ ...kept, draft: text, draft_sources });
    void saveDraft(id, { text, sources: draft_sources }).catch(() => undefined); // kept and tried again, see lib/drafts.ts
  }, [id]);
  const saving = useDraftState(id);

  // Also while typing, and when the window closes.
  useEffect(() => {
    if (draft === saved.current) return;
    unsavedSince.current ||= Date.now();
    const t = window.setTimeout(keep, autosaveIn(unsavedSince.current));
    return () => window.clearTimeout(t);
  }, [draft, keep]);
  useEffect(() => {
    window.addEventListener("pagehide", keep);
    return () => window.removeEventListener("pagehide", keep);
  }, [keep]);

  const mounted = useRef(true);
  const rewrites = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      rewrites.current++;
      keep();
    };
  }, [keep]);

  const replaceText = useCallback((text: string) => {
    typed.current = text;
    setDraft(text);
  }, []);

  // Once a draft the founder asked for is here, the cursor goes to it, ready to edit or send.
  const asked = useRef(false);
  const generate = useCallback(async (withFix = false) => {
    setDrafting(true);
    setError(null);
    setNote("");
    try {
      keep();
      await settleDraft(id);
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
        keep();
        return;
      }
      dropDraft(id); // a save of the older text that is still being retried would replace this one
      setDrafts((n) => n + 1);
      setEmail(e);
      replaceText(e.draft || "");
      setOther(before.trim() && before !== e.draft ? { text: before, undone: false } : null);
    } catch (err) {
      setError(err as Error, () => void generate(withFix));
    } finally {
      setDrafting(false);
    }
  }, [id, keep, replaceText, setEmail, setError]);

  function ask(withFix = false) {
    asked.current = true;
    void generate(withFix);
  }
  useEffect(() => {
    if (!drafts || !asked.current) return;
    asked.current = false;
    // Not while they are typing somewhere else, such as in the search or the ask window.
    const at = document.activeElement;
    if (at?.closest("[data-reply-card]") || !(isTyping(at) || at?.closest("[role=dialog], [role=menu]"))) focusReply();
  }, [drafts]);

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
      madeFrom.current.set(text, sourcesAfter(how, sourcesOf(before)));
      replaceText(text);
      setOther({ text: before, undone: false });
      keep();
      return true;
    } catch (err) {
      if (rewrites.current === mine) setError(isOffline(err as Error) ? new Error("Your server can't be reached, so your text was kept.") : (err as Error), () => void rewrite(how, instruction));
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
    keep();
  }

  const [tries, setTries] = useState(0);
  useReconnect(() => {
    setErrorState((e) => (e && isOffline(e.error) ? null : e));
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
      .catch((err) => {
        // With a copy to read, a failed refresh changes nothing for the founder. The next one tries again.
        if (open && !(latest.current && isOffline(err as Error))) setError(err as Error, () => (setError(null), setTries((n) => n + 1)));
      });
    return () => {
      open = false;
    };
  }, [id, aiEnabled, generate, setEmail, setError, tries]);

  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  const send = useCallback(async () => {
    if (done.current || !draft.trim() || drafting || rewriting || sending || sent || !email || email.status === "sent") return;
    const name = email.reply_to || email.from_name || email.from_email || "them";
    const key = `reply:${id}`;
    const link = `/inbox?id=${encodeURIComponent(id)}`;
    setSending(true);
    setError(null);
    dismiss(key);
    keep(); // the app may close before the answer comes
    done.current = true;
    try {
      let out: EmailFull;
      try {
        out = await api.send(id, draft);
      } catch (err) {
        // No answer, or "already sent". The email itself says whether a reply went out.
        const unsure = err instanceof ApiError && (err.code === "timeout" || err.status === 409);
        const now = unsure ? await api.email(id).catch(() => null) : null;
        if (now?.status !== "sent") throw err;
        out = now;
      }
      dropDraft(id);
      keepEmail(out);
      const mine = out.draft === draft;
      if (mine) setSent(true);
      lastSent = Date.now();
      setTimeout(
        () => {
          // Told here and not in the reply, which is gone by now. The founder may be on another screen.
          if (mine) notify({ key, text: `Reply sent to ${name}`, tone: "good", action: { label: "View", to: link } });
          else notify({ key, text: `An earlier reply to ${name} had already gone out, so this one wasn't sent.`, tone: "bad", action: { label: "View", to: link } });
          sentRef.current();
        },
        mine && mounted.current ? 700 : 0,
      );
    } catch (err) {
      const problem = err as Error;
      done.current = false;
      keep(); // leaving the email skipped this, because the reply looked sent
      if (mounted.current) setError(mayHaveGone(problem) || isOffline(problem) ? new Error(sendProblem(problem, name)) : problem);
      else notify({ key, text: sendProblem(problem, name), tone: "bad", action: { label: "Open reply", to: `${link}&reply=1` } });
    } finally {
      setSending(false);
    }
  }, [draft, drafting, rewriting, email, id, keep, sending, sent, setError]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key !== "Enter" || chatOpen || commandOpen) return;
      // Those have an Enter of their own.
      const at = e.target instanceof HTMLElement ? e.target : null;
      if (at instanceof HTMLInputElement || at?.closest("[data-email-tools], [role=dialog]")) return;
      e.preventDefault();
      // After a send the next email opens by itself. A held or second press was meant for the last one.
      if (e.repeat || Date.now() - lastSent < 1700) return;
      // Only from the reply itself. Anywhere else the founder may be looking at another email, so it leads there first.
      if (at?.closest("[data-reply-card]")) void send();
      else focusReply();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, chatOpen, commandOpen]);

  const here = Boolean(email);
  const writing = drafting && !draft;
  const wanted = useRef(false);
  useEffect(() => {
    if (reply) wanted.current = true;
  }, [reply]);
  useEffect(() => {
    // The box isn't there while the email loads or a first draft is written.
    if (wanted.current && here && !writing && focusReply()) wanted.current = false;
  }, [reply, here, writing]);

  if (!email) {
    return error ? <Problem {...error} className="m-8" /> : <EmailSkeleton />;
  }

  const answered = email.status === "sent";
  const isDone = email.status === "archived";
  const investors = me?.investor_emails ?? [];
  const facts = factsFor(email, { meetings: meetings.data?.events ?? [], metrics: metrics.data ?? null, investors, issues: issues.data?.github.issues, now: new Date() });
  const bug = looksLikeBug(email);
  const sources = sourcesOf(draft);
  const to = email.reply_to || email.from_name || email.from_email;
  const status = sending
    ? "Sending…"
    : sent
      ? ""
      : saving === "failed"
        ? "Not saved yet. Your text is kept here."
        : note;

  return (
    <div className="mx-auto max-w-3xl px-8 py-7">
      <div className="flex flex-wrap items-start justify-end gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h2 id="email-title" dir="auto" tabIndex={-1} className="text-2xl font-medium tracking-[-0.025em] text-fg outline-none [overflow-wrap:anywhere]">{email.subject || "(no subject)"}</h2>
          <div className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            <bdi>{email.from_name}</bdi> <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
          </div>
        </div>
        <div data-email-tools className="flex items-center gap-1">
          {email.lane !== "fyi" && bug && <FixButton email={email} />}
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
          {/* It doesn't read like a bug report, but the founder may know better. */}
          {email.lane !== "fyi" && !bug && <FixButton email={email} menu />}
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
      <EmailBody body={email.body || email.snippet || "No text in this email. Open it in Gmail to see the rest."} className="mt-6" />

      {answered ? (
        <section aria-label="Your reply" className="mt-6 rounded-lg border border-base bg-base-2">
          <div className="flex items-center gap-2 border-b border-base px-4 py-2.5 text-sm">
            <CheckCircle2 className="h-4 w-4 text-good" />
            <span className="font-medium text-fg">You replied{email.reply_to && ` to ${email.reply_to}`}</span>
            {email.sent_at && <span className="text-xs text-subtle">{whenLabel(email.sent_at)}</span>}
          </div>
          <div dir="auto" className="selectable whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed text-fg [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
            <MailText text={email.draft || ""} />
          </div>
        </section>
      ) : (
        <div data-reply-card className="mt-7 rounded-xl bg-base-3 ring-[rgb(var(--fg-3)/0.6)] focus-within:ring-1">
          <div className="flex items-center gap-2 px-4 pt-3">
            <span className="text-sm text-subtle">Reply</span>
            <div className="flex flex-1 flex-wrap gap-1">
              {draftLabels(draft, sources).map((label) => (
                <Chip key={label} tone={sources.includes(label) ? "accent" : "default"}>
                  {label}
                </Chip>
              ))}
            </div>
            {!sent && fix && (
              <Button
                variant="secondary"
                className="bg-base-4 px-2.5 py-1 text-xs"
                onClick={() => ask(true)}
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
                onClick={() => ask()}
                disabled={drafting || rewriting || sending}
              >
                {drafting ? "Drafting…" : draft ? "Redraft" : "Draft"}
              </Button>
            )}
          </div>
          {writing ? (
            <div className="flex items-center gap-2 px-4 py-6 text-sm text-subtle">
              <Spinner /> Drafting…
            </div>
          ) : (
            <textarea
              id="reply"
              dir="auto"
              key={drafts}
              aria-label="Your reply"
              onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (rewriting) stopRewrite("You edited the reply, so the rewrite was stopped.");
              }}
              onBlur={keep}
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
            {error && <Problem {...error} className="mx-4 mb-3" />}
            <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-1">
              <span role="status" className="text-xs text-subtle">
                {status}
              </span>
              <span id="reply-to" title={email.reply_to || email.from_email || undefined} className="ml-auto min-w-0 truncate text-xs text-muted">
                {to && (
                  <>
                    To <bdi>{to}</bdi>
                  </>
                )}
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
                  <Button key="send" variant="primary" aria-describedby="reply-to" className="disabled:bg-base-4" onClick={send} loading={sending} disabled={drafting || rewriting || !draft.trim()}>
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
