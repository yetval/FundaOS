import { Archive, CheckCircle2, Inbox, Send } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, isOffline, type EmailFull, type EmailSummary, type Lane } from "../../lib/api";
import { useApp } from "../../lib/app";
import { useKnown } from "../../lib/known";
import { factsFor, looksLikeBug, reportsBug } from "../../lib/day";
import { autosaveIn, draftLabels, sourcesAfter } from "../../lib/drafts";
import { dropDraft, fetchEmail, isFollowUp, keepEmail, peekEmail, replaced, replyIn, replyKey, saveDraft, settleDraft, useDraftState, useKept, withReply } from "../../lib/inbox";
import { isTyping } from "../../lib/keys";
import { useReconnect } from "../../lib/online";
import { firstName } from "../../lib/promises";
import { dismissDecision, stillFixed } from "../../lib/promiseStore";
import { sendReply, useOutgoing } from "../../lib/sending";
import { whenLabel } from "../../lib/snooze";
import { cn, modKey, openExternal, timeAgo } from "../../lib/utils";
import { askFixed, useAskFixed } from "../../workspace/askFixed";
import { isDesktop } from "../../workspace/catalog";
import { fixFor, theFix } from "../../workspace/fixRecord";
import { Bone, Button, Chip, Spinner } from "../ui";
import EmailBody, { MailText } from "./EmailBody";
import FixButton from "./FixButton";
import FixedCheck from "./FixedCheck";
import { focusReply } from "./focusReply";
import KeepOnHome from "./KeepOnHome";
import Problem from "./Problem";
import PromiseLine from "./PromiseLine";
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
/** What the founder said about staying on Home, for as long as the app is open. */
const stays = new Map<string, boolean>();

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

/** What is written in an email changes with where it stands: the reply, then nothing, then the news that it's fixed. Each starts fresh. */
export default function EmailDetail(props: Props) {
  const kept = useKept(props.id);
  // Pressing "Shipped?" here leads on to telling the customer.
  const [shipped, setShipped] = useState(false);
  return <Detail key={`${kept ? replyKey(kept) : props.id}:${kept?.status === "sent"}`} {...props} reply={props.reply || shipped} onShipped={setShipped} />;
}

function Detail({ id, aiEnabled, reply = false, snoozing, setSnoozing, onDone, onSnooze, onReturn, onSent, onShipped }: Props & { onShipped: (shipped: boolean) => void }) {
  const [email, setEmailState] = useState<EmailFull | null>(() => peekEmail(id));
  const [first] = useState(() => email && replyIn(email));
  const [draft, setDraft] = useState(first?.text ?? "");
  const [drafting, setDrafting] = useState(false);
  const [drafts, setDrafts] = useState(0);
  const [rewriting, setRewriting] = useState(false);
  // What the last rewrite or redraft replaced. Undo swaps the two, so neither text is ever lost.
  const [other, setOther] = useState(() => replaced.get(email ? replyKey(email) : id));
  const [note, setNote] = useState("");
  const [error, setErrorState] = useState<{ error: Error; retry?: () => void } | null>(null);
  const setError = useCallback((error: Error | null, retry?: () => void) => setErrorState(error && { error, retry }), []);
  const { me, chatOpen, commandOpen } = useApp();
  const known = useKnown();

  const promise = useKept(id)?.promise ?? null;
  const followUp = promise?.shipped_at ? promise : null;
  const key = followUp ? replyKey({ id, promise }) : id;
  const sending = useOutgoing().some((o) => o.key === key);
  const repo = promise?.fix_email_id ?? id;
  const fix = isDesktop() ? fixFor(repo) : null;
  const asking = useAskFixed(repo);
  const [stay, setStay] = useState(() => stays.get(id));

  // Keep what the founder typed when they leave the email. `saved` is the text last handed over to be saved.
  const saved = useRef(draft);
  const typed = useRef(draft);
  typed.current = draft;
  const latest = useRef(email);
  // What each text was made from. A text that isn't in here is the founder's own.
  const madeFrom = useRef(new Map<string, string[]>(first?.text ? [[first.text, first.sources]] : []));
  const sourcesOf = (text: string) => madeFrom.current.get(text) ?? [];
  const setEmail = useCallback((e: EmailFull) => {
    latest.current = e;
    const { text, sources } = replyIn(e);
    if (text) madeFrom.current.set(text, sources);
    keepEmail(e);
    setEmailState(e);
  }, []);
  const unsavedSince = useRef(0);
  const keep = useCallback(() => {
    if (typed.current === saved.current) return;
    const text = typed.current;
    saved.current = text;
    unsavedSince.current = 0;
    const reply = { text, sources: madeFrom.current.get(text) ?? [] };
    // Its status may have changed since it was opened, and the kept copy knows.
    const kept = peekEmail(id) ?? latest.current;
    if (kept && replyKey(kept) === key) keepEmail(withReply(kept, reply));
    void saveDraft(key, reply).catch(() => undefined); // kept and tried again, see lib/drafts.ts
  }, [id, key]);
  const saving = useDraftState(key);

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
      await settleDraft(key);
      // Only what the founder said is the fix. A follow-up goes without, when the repo can't tell any more.
      const changes = (withFix || followUp) && isDesktop() ? ((await theFix(repo).catch((e) => (followUp ? null : Promise.reject(e)))) ?? undefined) : undefined;
      if (withFix && !changes) return askFixed({ emailId: repo, then: "reply" });
      // They wait for a fix that was said to be done for another customer.
      if (withFix && promise && !promise.fixed_at) void stillFixed(promise).catch(() => undefined);
      const before = typed.current;
      // Before the server has a new draft, or leaving now would lose this one.
      if (before.trim()) replaced.set(key, { text: before, undone: false });
      const e = followUp ? await api.draftFollowUp(followUp.id, id, changes) : await api.draft(id, changes);
      if (!mounted.current) return;
      const text = replyIn(e).text;
      saved.current = text;
      if (typed.current !== before) {
        setNote("You edited the reply, so the new draft was left out.");
        keep();
        return;
      }
      dropDraft(key); // a save of the older text that is still being retried would replace this one
      setDrafts((n) => n + 1);
      setEmail(e);
      replaceText(text);
      setOther(before.trim() && before !== text ? { text: before, undone: false } : null);
      if (before === text) replaced.set(key, null);
    } catch (err) {
      setError(err as Error, () => void generate(withFix));
    } finally {
      setDrafting(false);
    }
  }, [id, key, repo, followUp?.id, keep, replaceText, setEmail, setError]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!before.trim() || drafting || rewriting || sending) return false;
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
      swapped({ text: before, undone: false });
      keep();
      return true;
    } catch (err) {
      if (rewrites.current === mine) setError(isOffline(err as Error) ? new Error("Your server can't be reached, so your text was kept.") : (err as Error), () => void rewrite(how, instruction));
      return false;
    } finally {
      if (rewrites.current === mine) setRewriting(false);
    }
  }

  function swapped(next: typeof other) {
    setOther(next);
    replaced.set(key, next);
  }
  function swap() {
    if (!other) return;
    const now = typed.current;
    replaceText(other.text);
    swapped({ text: now, undone: !other.undone });
    setNote("");
    keep();
  }

  const replyRef = useRef(reply);
  replyRef.current = reply;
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
        const { text } = replyIn(e);
        saved.current = text;
        setEmail(e);
        setDraft(text);
        const waiting = (e.status === "new" || e.status === "drafted") && !e.snoozed;
        if (isFollowUp(e)) {
          // The next step is telling the customer, so the news is written at once. An older draft stays one Undo away.
          if (e.promise!.draft === null && replyKey(e) === key) replyRef.current ? ask() : void generate();
        } else if (!e.draft && aiEnabled && e.lane !== "fyi" && waiting) void generate();
      })
      .catch((err) => {
        // With a copy to read, a failed refresh changes nothing for the founder. The next one tries again.
        if (open && !(latest.current && isOffline(err as Error))) setError(err as Error, () => (setError(null), setTries((n) => n + 1)));
      });
    return () => {
      open = false;
    };
  }, [id, key, aiEnabled, generate, setEmail, setError, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  const demo = Boolean(me?.server?.demo_mode);
  const send = useCallback(() => {
    if (!draft.trim() || drafting || rewriting || sending || !email || (email.status === "sent" && !followUp)) return;
    keep(); // so the text is safe whatever happens until it goes out
    setError(null);
    const { subject, from_name, from_email } = email;
    const going = sendReply({
      key,
      email: { id, subject, from_name, from_email },
      promiseId: followUp?.id ?? null,
      text: draft,
      name: email.reply_to || from_name || from_email || "them",
      bug: stay ?? (email.lane !== "fyi" && reportsBug(email)),
      demo,
    });
    if (!going) return;
    if (followUp) dismissDecision(followUp);
    lastSent = Date.now();
    if (email.status !== "sent") sentRef.current();
  }, [draft, drafting, rewriting, sending, email, followUp, key, id, demo, stay, keep, setError]);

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
      if (at?.closest("[data-reply-card]")) send();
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

  // As tall as the reply, so its first line is never scrolled away. A window that changes size wraps it anew.
  const box = useRef<HTMLTextAreaElement>(null);
  const shown = email !== null && !drafting;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.offsetWidth;
    const watch = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      fit();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [draft, shown, drafts]);
  if (!email) {
    return error ? <Problem {...error} className="m-8" /> : <EmailSkeleton />;
  }

  const answered = email.status === "sent";
  const isDone = email.status === "archived";
  const facts = factsFor(email, known);
  const bug = looksLikeBug(email);
  const sources = sourcesOf(draft);
  const to = email.reply_to || email.from_name || email.from_email;
  const status = sending ? "Sending…" : saving === "failed" ? "Not saved yet. Your text is kept here." : note;
  const replies = answered ? [{ body: email.draft ?? "", sent_at: email.sent_at }, ...(email.follow_ups ?? [])] : [];

  return (
    <div className="mx-auto max-w-3xl px-8 py-7">
      <div className="flex flex-wrap items-start justify-end gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h2 id="email-title" dir="auto" tabIndex={-1} className="selectable text-2xl font-medium tracking-[-0.025em] text-fg outline-none [overflow-wrap:anywhere]">{email.subject || "(no subject)"}</h2>
          <div className="selectable mt-1 text-sm text-muted [overflow-wrap:anywhere]">
            <bdi>{email.from_name}</bdi> <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
          </div>
        </div>
        <div data-email-tools className="flex flex-wrap items-center justify-end gap-1">
          {email.lane !== "fyi" && bug && <FixButton email={email} />}
          {(isDone || email.snoozed) && (
            <Button variant="ghost" onClick={() => onReturn(email)} title="Move back to the inbox (U)">
              <Inbox className="h-4 w-4" /> Move to inbox
            </Button>
          )}
          {/* A reply on its way settles this email, so there is nothing to snooze or finish until it is back. */}
          {!answered && !isDone && !sending && <SnoozeButton open={snoozing} setOpen={setSnoozing} onSnooze={(at) => onSnooze(email, at)} />}
          {!answered && !isDone && !sending && (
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
              <dt className="selectable tabular text-sm font-medium text-fg">
                {f.url ? (
                  <button onClick={() => void openExternal(f.url!)} title="Opens in your browser" className="after:absolute after:inset-0 after:rounded-xl">
                    {f.value}
                  </button>
                ) : (
                  f.value
                )}
              </dt>
              <dd className="selectable max-w-64 truncate text-xs text-subtle" title={f.note}>
                {f.note}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <EmailBody body={email.body || email.snippet || "No text in this email. Open it in Gmail to see the rest."} className="mt-6" />

      {replies.map((sent, i) => (
        <section key={i} aria-label={i ? "Your follow-up" : "Your reply"} className={cn("rounded-lg border border-base bg-base-2", i ? "mt-3" : "mt-6")}>
          <div className="flex items-center gap-2 border-b border-base px-4 py-2.5 text-sm">
            <CheckCircle2 className="h-4 w-4 text-good" />
            <span className="font-medium text-fg">{i ? "You wrote again" : `You replied${email.reply_to ? ` to ${email.reply_to}` : ""}`}</span>
            {sent.sent_at && <span className="text-xs text-subtle">{whenLabel(sent.sent_at)}</span>}
          </div>
          <div dir="auto" className="selectable whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed text-fg [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
            <MailText text={sent.body} />
          </div>
        </section>
      ))}
      {promise && <PromiseLine promise={promise} email={email} sending={sending} onShipped={onShipped} className="mt-5" />}
      {asking && (
        <FixedCheck
          emailId={repo}
          promise={promise}
          name={firstName(email) === "them" ? "this customer" : firstName(email)}
          forReply={asking.then === "reply"}
          onYes={() => (askFixed(null), asking.then === "reply" && ask(true))}
          onNo={() => askFixed(null)}
        />
      )}
      {(!answered || followUp) && (
        <div data-reply-card className={cn(promise ? "mt-3" : "mt-7", "rounded-xl bg-base-3 ring-[rgb(var(--fg-3)/0.6)] focus-within:ring-1")}>
          <div className="flex items-center gap-2 px-4 pt-3">
            <span className="text-sm text-subtle">{followUp && answered ? "Follow-up" : "Reply"}</span>
            <div className="flex flex-1 flex-wrap gap-1">
              {draftLabels(draft, sources).map((label) => (
                <Chip key={label} tone={sources.includes(label) ? "accent" : "default"}>
                  {label}
                </Chip>
              ))}
            </div>
            {!followUp && fix && (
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
          </div>
          {writing ? (
            <div className="flex items-center gap-2 px-4 py-6 text-sm text-subtle">
              <Spinner /> Drafting…
            </div>
          ) : (
            <textarea
              id="reply"
              ref={box}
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
              readOnly={sending}
              maxLength={20000}
              rows={7}
              placeholder="Write a reply…"
              className={cn("block w-full resize-none overflow-hidden bg-transparent px-4 py-3 text-sm leading-relaxed text-fg placeholder:text-subtle focus:outline-none", drafts > 0 && "appear")}
            />
          )}
          <RewriteBar
            off={!aiEnabled}
            disabled={!draft.trim() || drafting || sending}
            busy={rewriting}
            onRun={rewrite}
            onStop={() => stopRewrite()}
            swap={other && { label: other.undone ? "Redo" : "Undo", run: swap }}
          />
          {!answered && !promise && !sending && (
            <KeepOnHome on={stay ?? (email.lane !== "fyi" && reportsBug(email))} onChange={(on) => (stays.set(id, on), setStay(on))} />
          )}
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
                    {Boolean(email.cc?.length) && <span title={email.cc!.join(", ")}>. Without {email.cc!.length === 1 ? email.cc![0] : `${email.cc!.length} others`} in Cc</span>}
                  </>
                )}
              </span>
              <Button variant="primary" aria-describedby="reply-to" className="disabled:bg-base-4" onClick={send} loading={sending} disabled={drafting || rewriting || !draft.trim()}>
                <Send className="h-4 w-4" /> Send <kbd className="ml-1 text-2xs opacity-70">{modKey}↵</kbd>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
