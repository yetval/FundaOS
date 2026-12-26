import { Archive, CheckCircle2, Inbox, Send, Undo2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, isOffline, type EmailFull, type EmailSummary } from "../../lib/api";
import { useApp } from "../../lib/app";
import { useKnown } from "../../lib/known";
import { factsFor, looksLikeBug, reportsBug } from "../../lib/day";
import { autosaveIn, draftLabels, NOT_SAVED, sourcesAfter } from "../../lib/drafts";
import { dropDraft, fetchEmail, isFollowUp, keepEmail, markOf, peekEmail, placeOf, replaced, replyIn, replyKey, saveDraft, settleDraft, useDraftState, useKept, withReply, writesIn, type Place } from "../../lib/inbox";
import { isTyping } from "../../lib/keys";
import { useReconnect } from "../../lib/online";
import { firstName } from "../../lib/promises";
import { dismissDecision, stillFixed } from "../../lib/promiseStore";
import { sendReply, useOutgoing, wentOut } from "../../lib/sending";
import { whenLabel } from "../../lib/snooze";
import { cn, modKey, timeAgo } from "../../lib/utils";
import { askFixed, useAskFixed } from "../../workspace/askFixed";
import { isDesktop } from "../../workspace/catalog";
import { fixFor, theFix } from "../../workspace/fixRecord";
import { Bone, Button, endClass, Spinner } from "../ui";
import EmailBody, { MailText } from "./EmailBody";
import Facts from "./Facts";
import FixButton from "./FixButton";
import FixedCheck from "./FixedCheck";
import { focusReply } from "./focusReply";
import KeepOnHome from "./KeepOnHome";
import Problem from "./Problem";
import PromiseLine from "./PromiseLine";
import RewriteBar, { type RewriteKind } from "./RewriteBar";
import SnoozeButton from "./SnoozeButton";
import { factColumn, paneBar, paneTracks, textColumn } from "./tracks";

const PLACE_LABEL: Record<Place, string> = { urgent: "Urgent", reply: "Reply", fyi: "FYI", snoozed: "Snoozed", sent: "Sent", done: "Done" };

/** Same shape as an open email, so nothing jumps when it arrives. */
export function EmailSkeleton({ folded }: { folded: boolean }) {
  return (
    <div className={cn("appear-late", paneTracks)} aria-busy="true" aria-label="Opening the email">
      <div className={paneBar}>
        <Bone className="h-2.5 w-32" />
      </div>
      <div className={cn(textColumn(folded), "pt-2")}>
        <div className="flex h-7 items-center">
          <Bone className="h-5 w-1/2" />
        </div>
        <div className="mt-1 flex h-5 items-center">
          <Bone className="h-2.5 w-2/5" />
        </div>
      </div>
      <div className={cn(textColumn(folded), "mt-6 space-y-3.5 pt-1.5")}>
        <Bone className="w-full" />
        <Bone className="w-11/12" />
        <Bone className="w-1/3" />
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
  /** Its fix is open beside it, so there is half the room. */
  fixing: boolean;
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

function Detail({ id, aiEnabled, reply = false, fixing, snoozing, setSnoozing, onDone, onSnooze, onReturn, onSent, onShipped }: Props & { onShipped: (shipped: boolean) => void }) {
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

  const kept = useKept(id);
  const promise = kept?.promise ?? null;
  const followUp = promise?.shipped_at ? promise : null;
  const key = followUp ? replyKey({ id, promise }) : id;
  const sending = useOutgoing().some((o) => o.key === key);
  // An earlier try that isn't settled. See lib/whatWent.ts.
  const mark = kept && !sending ? markOf(kept) : null;
  const notSaved = mark?.state === "went_out";
  const mayHaveGone = mark?.state === "unknown";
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
    const done = writesIn(keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      done();
    };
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
    if (!draft.trim() || drafting || rewriting || sending || notSaved || !email || (email.status === "sent" && !followUp)) return;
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
      again: mayHaveGone,
    });
    if (!going) return;
    if (followUp) dismissDecision(followUp);
    lastSent = Date.now();
    if (email.status !== "sent") sentRef.current();
  }, [draft, drafting, rewriting, sending, notSaved, mayHaveGone, email, followUp, key, id, demo, stay, keep, setError]);

  const [settling, setSettling] = useState(false);
  /** The earlier try went out. What was sent then is written down, whatever is in the box now. */
  async function itWentOut() {
    if (!email) return;
    setSettling(true);
    setError(null);
    try {
      await wentOut({ key, email, promiseId: followUp?.id ?? null });
    } catch (err) {
      if (mounted.current) setError(err as Error, () => void itWentOut());
    } finally {
      if (mounted.current) setSettling(false);
    }
  }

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

  // As tall as the reply, up to a good part of the window, so its first line isn't scrolled away. A window that changes size wraps it anew.
  const box = useRef<HTMLTextAreaElement>(null);
  const shown = email !== null && !drafting;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const pane = el.closest("[data-pane]");
    const fit = () => {
      // For a moment it is small, and what is around it must not move because of that.
      const at = pane?.scrollTop ?? 0;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      if (pane && pane.scrollTop !== at) pane.scrollTop = at;
    };
    fit();
    let width = el.offsetWidth;
    const watch = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      requestAnimationFrame(fit); // not while its size is being told
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [draft, shown, drafts]);
  if (!email) {
    return error ? <Problem {...error} className="mx-6 mt-11" /> : <EmailSkeleton folded={fixing} />;
  }

  const answered = email.status === "sent";
  const isDone = email.status === "archived";
  const facts = factsFor(email, known);
  const bug = looksLikeBug(email);
  const sources = sourcesOf(draft);
  const to = email.reply_to || email.from_name || email.from_email;
  const without = email.cc?.length ? `Without ${email.cc.length === 1 ? email.cc[0] : `${email.cc.length} others`} in Cc` : "";
  const status = sending ? "Sending…" : saving === "failed" ? "Not saved yet. Your text is kept here." : note;
  const replies = answered ? [{ body: email.draft ?? "", sent_at: email.sent_at }, ...(email.follow_ups ?? [])] : [];
  const where = email.snoozed && email.snoozed_until ? `Snoozed until ${whenLabel(email.snoozed_until)}` : PLACE_LABEL[placeOf(email)];
  const about = [email.snoozed_until && !email.snoozed && "Back from snooze", email.reason].filter(Boolean).join(" · ");
  const undo = other && { label: other.undone ? "Redo" : "Undo", run: swap };
  const blocked = drafting || rewriting || sending || notSaved;
  // As high while a first draft is written as it is to write in.
  const least = "min-h-[90px] [@media(min-height:640px)]:min-h-[112px] [@media(min-height:760px)]:min-h-[134px]";
  // Whole lines, so a long reply is never cut through the middle of one.
  const most = asking ? "max-h-[90px]" : "max-h-[134px] [@media(min-height:640px)]:max-h-[200px] [@media(min-height:760px)]:max-h-[266px] [@media(min-height:960px)]:max-h-[376px]";

  return (
    <div className={paneTracks}>
      <div className={cn(textColumn(fixing), "pt-2")}>
        <h2 id="email-title" dir="auto" tabIndex={-1} className="selectable text-xl font-medium tracking-[-0.02em] text-fg outline-none [overflow-wrap:anywhere] [text-wrap:wrap]">{email.subject || "(no subject)"}</h2>
        <div className="selectable mt-1 text-sm text-muted [overflow-wrap:anywhere]">
          <bdi>{email.from_name}</bdi> <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
        </div>
      </div>
      <div className={paneBar}>
        <p data-card-title="" title={[where, about].filter(Boolean).join(" · ")} className="min-w-0 flex-1 truncate text-sm font-medium text-muted">
          {where}
          {about && <span className="text-xs font-normal text-subtle"> · {about}</span>}
        </p>
        <div data-email-tools className={cn("flex shrink-0 items-center gap-1 [&>span:last-child]:-mr-1.5", endClass)}>
          {/* While the fix is open, the pane beside this is the fix. */}
          {email.lane !== "fyi" && bug && !fixing && <FixButton email={email} />}
          {(isDone || email.snoozed) && (
            <Button variant="ghost" size="sm" onClick={() => onReturn(email)} title="Move back to the inbox (U)">
              <Inbox className="h-4 w-4" /> Move to inbox
            </Button>
          )}
          {/* A reply on its way settles this email, so there is nothing to snooze or finish until it is back. */}
          {!answered && !isDone && !sending && <SnoozeButton open={snoozing} setOpen={setSnoozing} onSnooze={(at) => onSnooze(email, at)} />}
          {!answered && !isDone && !sending && (
            <Button variant="ghost" size="sm" onClick={() => onDone(email)} title="Mark done (E)">
              <Archive className="h-4 w-4" /> Done
            </Button>
          )}
          {/* It doesn't read like a bug report, but the founder may know better. */}
          {email.lane !== "fyi" && !bug && !fixing && <FixButton email={email} menu />}
        </div>
      </div>
      {facts.length > 0 && <Facts facts={facts} folded={fixing} className={cn(textColumn(fixing), "mt-5", !fixing && factColumn)} />}

      <div className={cn(textColumn(fixing), "mt-6")}>
        <EmailBody body={email.body || email.snippet || "No text in this email. Open it in Gmail to see the rest."} />
        {replies.map((sent, i) => (
          <section key={i} aria-label={i ? "Your follow-up" : "Your reply"} className={cn("rounded-xl bg-base-3 px-4 py-3", i ? "mt-3" : "mt-7")}>
            <div className="flex items-center gap-2 text-xs text-subtle">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-good" />
              <span className="min-w-0 truncate" title={email.reply_to ?? undefined}>
                <span className="font-medium text-muted">{i ? "You wrote again" : `You replied${email.reply_to ? ` to ${email.reply_to}` : ""}`}</span>
                {sent.sent_at && ` · ${whenLabel(sent.sent_at)}`}
              </span>
            </div>
            <div dir="auto" className="selectable mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-fg [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
              <MailText text={sent.body} />
            </div>
          </section>
        ))}
      </div>
      {/* Right under the message. When that is longer than the pane, all of this stays in view at the bottom and the
          message scrolls behind it, so there is never half a reply. A very low window has no room for both. */}
      <div className={cn(textColumn(fixing), "z-[5] mt-7 bg-base-2 pb-5 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-[rgb(var(--bg-2))] before:to-[rgb(var(--bg-2)/0)] [@media(max-height:539px)]:relative [@media(min-height:540px)]:sticky [@media(min-height:540px)]:bottom-0")}>
        {promise && <PromiseLine promise={promise} email={email} sending={sending} asking={Boolean(asking)} onShipped={onShipped} className="mb-2" />}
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
          <div data-reply-card className="rounded-xl bg-base-3 ring-[rgb(var(--fg-3)/0.6)] focus-within:ring-1">
            {/* Who it goes to is said when that isn't simply whoever wrote. */}
            <p id="reply-to" title={[email.reply_to || email.from_email, email.cc?.join(", ")].filter(Boolean).join("\nCc: ") || undefined} className={email.reply_to || without ? "truncate px-4 pt-3 text-xs text-muted" : "sr-only"}>
              {to && (
                <>
                  To <bdi>{to}</bdi>
                  {without && `. ${without}`}
                </>
              )}
            </p>
            {writing ? (
              <div className={cn("flex items-start gap-2 px-4 py-3 text-sm leading-relaxed text-subtle", least)}>
                <Spinner className="mt-[3px]" /> Drafting…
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
                readOnly={sending || notSaved}
                maxLength={20000}
                rows={3}
                placeholder={`${followUp && answered ? "Write again to" : "Reply to"} ${email.from_name || to || "them"}…`}
                className={cn(
                  "block w-full resize-none overflow-y-auto border-y-[12px] border-transparent bg-transparent px-4 text-sm leading-relaxed text-fg placeholder:text-subtle focus:outline-none",
                  least,
                  most,
                  drafts > 0 && "appear",
                )}
              />
            )}
            {/* Where the words came from, and whether a template wrote them. */}
            <div className="flex flex-wrap gap-x-3 px-4 text-xs text-subtle">
              {!writing && draftLabels(draft, sources).length > 0 && <span className="pb-2">{draftLabels(draft, sources).join(" · ")}</span>}
              <span role="status" className="[&:not(:empty)]:pb-2">
                {status}
              </span>
            </div>
            {aiEnabled && <RewriteBar disabled={!draft.trim() || drafting || sending} busy={rewriting} onRun={rewrite} onStop={() => stopRewrite()} swap={undo} />}
            {error && <Problem {...error} className="mx-4 mb-3" />}
            {(notSaved || mayHaveGone) && (
              <p role="status" className="px-4 pb-3 text-sm text-fg">
                {notSaved ? `Your reply ${NOT_SAVED}` : `A reply may have gone out already${mark?.at ? `, ${whenLabel(mark.at)}` : ""}. Look in Sent in Gmail.`}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
              <Button variant={draft || fix ? "ghost" : "secondary"} className="bg-base-4 hover:bg-base-4" data-draft title="Draft a reply (D)" onClick={() => ask()} disabled={blocked}>
                {drafting ? "Drafting…" : draft ? "Redraft" : "Draft"}
              </Button>
              {!followUp && fix && (
                <Button className="bg-base-4 hover:bg-base-4" onClick={() => ask(true)} disabled={blocked} title={`Sends what changed in ${fix.cwd} to your FundaOS server to write the reply`}>
                  Reply with the fix
                </Button>
              )}
              {!aiEnabled && undo && (
                <Button variant="ghost" onClick={undo.run} disabled={!draft.trim() || drafting || sending}>
                  <Undo2 className="h-3.5 w-3.5" /> {undo.label}
                </Button>
              )}
              {!answered && !promise && !sending && !mark && <KeepOnHome on={stay ?? (email.lane !== "fyi" && reportsBug(email))} onChange={(on) => (stays.set(id, on), setStay(on))} />}
              {mayHaveGone && (
                <Button className="ml-auto bg-base-4 hover:bg-base-4" onClick={() => void itWentOut()} loading={settling}>
                  It went out
                </Button>
              )}
              {notSaved ? (
                <Button variant="primary" className="ml-auto" onClick={() => void itWentOut()} loading={settling}>
                  Write it down
                </Button>
              ) : (
                <Button variant="primary" aria-describedby="reply-to" className={cn("disabled:bg-base-4", !mayHaveGone && "ml-auto")} onClick={send} loading={sending} disabled={drafting || rewriting || settling || !draft.trim()}>
                  <Send className="h-4 w-4" /> {mayHaveGone ? "Send again" : "Send"} <kbd className="ml-1 text-2xs opacity-70">{modKey}↵</kbd>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
