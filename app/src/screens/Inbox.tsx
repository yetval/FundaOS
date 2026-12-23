import { AnimatePresence, motion } from "framer-motion";
import { Archive, CheckCircle2, PenLine, RefreshCw, Send, SquareTerminal } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Bone, Button, Chip, ErrorNote, Kbd, PageHeader, Spinner } from "../components/ui";
import { api, ApiError, isOffline, type EmailFull, type Lane } from "../lib/api";
import { useApp } from "../lib/app";
import { fetchEmail, keepEmail, loadInbox, peekEmail, saveDraft, syncInbox, takeOut, useInbox, warmEmail } from "../lib/inbox";
import { useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import { cn, modKey, timeAgo } from "../lib/utils";
import { isDesktop } from "../workspace/catalog";
import { fixChanges, fixCommand, fixFor, rememberFix, repoPath, withFixTerminal } from "../workspace/fix";
import { saver } from "../workspace/saver";

const LANES: { id: Lane; label: string; hint: string }[] = [
  { id: "urgent", label: "Urgent", hint: "Needs you today" },
  { id: "reply", label: "Reply", hint: "A person is waiting" },
  { id: "fyi", label: "FYI", hint: "No reply needed" },
];

export default function Inbox() {
  const { me, chatOpen, commandOpen } = useApp();
  const [params, setParams] = useSearchParams();
  const emails = useInbox();
  const [lane, setLane] = useState<Lane>("urgent");
  const [error, setError] = useState<Error | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [undo, setUndo] = useState<{ name: string; run: () => Promise<void> } | null>(null);
  const [selectedId, select] = useState<string | null>(() => params.get("id"));
  const opened = params.get("id");

  // Home and the brief open an email through the address. After that the choice lives here,
  // because address changes arrive a moment late and quick key presses would act on the old one.
  useEffect(() => {
    if (!opened) return;
    select(opened);
    setParams({}, { replace: true });
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      await syncInbox();
      setError(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void loadInbox().catch((e) => setError(e as Error));
    void sync();
  }, [sync]);
  useReconnect(() => void sync());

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
  const selected = visible.findIndex((e) => e.id === selectedId);

  function changeLane(next: Lane) {
    if (next === lane) return;
    setLane(next);
    select(null);
  }

  /** Takes a handled email off the list and opens the next one. Returns a way to put it back. */
  function onDone(id: string) {
    const idx = visible.findIndex((e) => e.id === id);
    const next = visible[idx + 1] ?? visible[idx - 1];
    const putBack = takeOut(id);
    if (selectedId === id) select(next?.id ?? null);
    return putBack;
  }

  function archive(id: string) {
    const email = emails?.find((e) => e.id === id);
    if (!email) return;
    const putBack = onDone(id);
    const saved = api.patchEmail(id, { status: "archived" });
    setUndo({
      name: email.from_name || email.from_email || "Email",
      run: async () => {
        setUndo(null);
        putBack();
        select(id);
        try {
          await saved;
          await api.patchEmail(id, { status: email.status === "drafted" ? "drafted" : "new" });
        } catch (e) {
          setError(e as Error);
        }
      },
    });
    saved.catch((e) => {
      putBack();
      setUndo(null);
      setError(e as Error);
    });
  }

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(t);
  }, [undo]);

  function move(by: number) {
    const next = visible[selected < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, selected + by))];
    if (!next) return;
    (document.activeElement as HTMLElement | null)?.blur();
    select(next.id);
    // Get the one after it ready too, so holding the key stays instant.
    const after = visible[visible.indexOf(next) + by];
    if (after) warmEmail(after.id);
  }

  function moveLane(by: number) {
    const next = LANES[LANES.findIndex((l) => l.id === lane) + by];
    if (next) changeLane(next.id);
  }

  useEffect(() => {
    if (selectedId) document.getElementById(`email-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  useKeys(
    {
      ArrowDown: () => move(1),
      j: () => move(1),
      ArrowUp: () => move(-1),
      k: () => move(-1),
      ArrowRight: () => moveLane(1),
      ArrowLeft: () => moveLane(-1),
      r: () => document.getElementById("reply")?.focus(),
      e: () => selected >= 0 && archive(visible[selected].id),
      z: () => void undo?.run(),
      Escape: () => select(null),
    },
    !chatOpen && !commandOpen,
  );

  return (
    <div className="relative flex h-full flex-col">
      <PageHeader
        title="Inbox"
        beside={
          <div className="flex gap-1" role="tablist" aria-label="Inbox lanes">
            {LANES.map((l) => (
              <button
                key={l.id}
                role="tab"
                aria-selected={lane === l.id}
                onClick={() => changeLane(l.id)}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2.5 py-1 text-[13px] transition-colors duration-150",
                  lane === l.id ? "bg-base-3 text-fg" : "text-subtle hover:text-fg",
                )}
                title={l.hint}
              >
                {l.label}
                <span className="tabular text-xs opacity-70">{counts[l.id]}</span>
              </button>
            ))}
          </div>
        }
        actions={
          <Button variant="ghost" onClick={sync} disabled={syncing} className="-mr-3">
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} /> Sync
          </Button>
        }
      />
      {error && !(emails && isOffline(error)) && (
        <div className="px-8 pb-3">
          <ErrorNote error={error instanceof ApiError && error.code === "not_connected" ? "Gmail isn't connected yet. Connect it in Settings." : error} />
        </div>
      )}

      <div className="flex min-h-0 flex-1 border-t border-base">
        <div className="w-[360px] shrink-0 overflow-y-auto border-r border-base">
          {emails === null && !error && <ListSkeleton />}
          {emails !== null && visible.length === 0 && (
            <div className="p-8 text-center text-sm text-subtle">{syncing && emails.every((e) => !e.lane) ? "Sorting your mail…" : error ? "No mail to show." : "Nothing here. Nice."}</div>
          )}
          {/* A handled email folds away. Switching lanes changes the whole list at once. */}
          <AnimatePresence key={lane} initial={false}>
            {visible.map((e) => (
              <motion.div
                key={e.id}
                id={`email-${e.id}`}
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
                <button
                  onClick={() => select(e.id)}
                  onMouseEnter={() => warmEmail(e.id)}
                  aria-current={selectedId === e.id}
                  className={cn(
                    "block w-full border-b border-base py-3.5 pl-8 pr-5 text-left -outline-offset-2",
                    selectedId === e.id ? "bg-base-3" : "hover:bg-base-2",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="flex-1 truncate text-[13px] font-semibold text-fg">{e.from_name || e.from_email}</span>
                    <span className="shrink-0 text-[11px] text-subtle">{timeAgo(e.received_at)}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[13px] text-muted">{e.subject}</div>
                  <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-subtle">{e.summary || e.snippet}</div>
                  {e.has_draft && (
                    <div className="mt-1.5 flex items-center gap-1 text-[11px] text-muted">
                      <PenLine className="h-3 w-3" /> Draft ready
                    </div>
                  )}
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto">
          {selectedId && emails?.some((e) => e.id === selectedId) ? (
            <EmailDetail key={selectedId} id={selectedId} aiEnabled={Boolean(me?.server?.ai_enabled)} onArchive={() => archive(selectedId)} onSent={() => onDone(selectedId)} />
          ) : selectedId && (emails === null || syncing) ? (
            <EmailSkeleton />
          ) : (
            visible.length > 0 && <Hints />
          )}
        </div>
      </div>

      <AnimatePresence>
        {undo && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            className="absolute bottom-6 left-8 z-10 flex items-center gap-3 rounded-lg border border-base bg-base-3 py-1.5 pl-3 pr-1.5 text-[13px] text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]"
          >
            {undo.name} marked done
            <button onClick={() => void undo.run()} className="flex items-center gap-2 rounded-md px-2 py-1 text-muted hover:bg-base-4 hover:text-fg">
              Undo <Kbd>Z</Kbd>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const HINTS: [string[], string][] = [
  [["↑", "↓"], "Move between emails"],
  [["←", "→"], "Switch lanes"],
  [["R"], "Reply"],
  [["E"], "Mark done"],
];

function Hints() {
  return (
    <div className="flex h-full items-center justify-center">
      <dl className="grid grid-cols-[auto_auto] items-center gap-x-4 gap-y-2.5 text-[13px] text-subtle">
        {HINTS.map(([keys, what]) => (
          <Fragment key={what}>
            <dt className="flex justify-end gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="appear-late" aria-busy="true" aria-label="Loading your mail">
      {[52, 40, 60].map((w) => (
        <div key={w} className="space-y-2.5 border-b border-base py-4 pl-8 pr-5">
          <Bone style={{ width: `${w}%` }} />
          <Bone style={{ width: `${w + 25}%` }} />
          <Bone className="w-full" />
        </div>
      ))}
    </div>
  );
}

/** Same shape as an open email, so nothing jumps when it arrives. */
function EmailSkeleton() {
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

/** Opens a coding agent in the founder's repo with the bug report, the customer and related PRs as context. */
function FixButton({ email }: { email: EmailFull }) {
  const { me, setMe } = useApp();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const [asking, setAsking] = useState(false);
  const [folder, setFolder] = useState(repoPath.get());
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function run(cwd: string) {
    if (!me) return;
    setBusy(true);
    setError(null);
    try {
      const { prompt } = await api.fixPrompt(email.id);
      if (!desktop) {
        await navigator.clipboard.writeText(fixCommand(prompt));
        setCopied(true);
        return;
      }
      repoPath.set(cwd);
      await rememberFix(email.id, cwd);
      const { workspace } = await saver.saveNow(withFixTerminal(me, prompt, cwd, email.subject));
      setMe({ ...me, workspace });
      navigate("/");
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  function click() {
    if (desktop && !folder.trim()) setAsking(true);
    else void run(folder.trim());
  }

  return (
    <div className="relative">
      <Button
        variant="secondary"
        onClick={click}
        loading={busy}
        title={desktop ? "Open Claude Code in your repo with this bug as context" : "Copy a Claude Code command for this bug"}
      >
        <SquareTerminal className="h-4 w-4" /> {desktop ? "Fix in terminal" : copied ? "Command copied" : "Copy fix command"}
      </Button>
      {asking && (
        <form
          onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
          className="appear absolute right-0 top-full z-10 mt-2 w-80 rounded-xl bg-base-2 p-3 shadow-lg ring-1 ring-[rgb(var(--border))]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!folder.trim()) return;
            setAsking(false);
            void run(folder.trim());
          }}
        >
          <label className="block text-xs text-muted" htmlFor="repo-folder">
            Your repo folder on this computer
          </label>
          <input
            id="repo-folder"
            autoFocus
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="~/code/app"
            className="mt-1.5 w-full rounded-lg bg-base px-3 py-2 font-mono text-[13px] text-fg outline-none ring-1 ring-[rgb(var(--border))] focus:ring-[rgb(var(--ring))]"
          />
          <div className="mt-2.5 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!folder.trim()}>
              Open terminal
            </Button>
          </div>
        </form>
      )}
      {error && <ErrorNote error={error} className="absolute right-0 top-full mt-2 w-72" />}
    </div>
  );
}

let lastSent = 0;

function EmailDetail({ id, aiEnabled, onArchive, onSent }: { id: string; aiEnabled: boolean; onArchive: () => void; onSent: () => void }) {
  const [email, setEmailState] = useState<EmailFull | null>(() => peekEmail(id));
  const [draft, setDraft] = useState(() => peekEmail(id)?.draft || "");
  const [drafting, setDrafting] = useState(false);
  const [drafts, setDrafts] = useState(0);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { chatOpen, commandOpen } = useApp();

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
    if (latest.current) keepEmail({ ...latest.current, draft: typed.current });
    await saveDraft(id, typed.current).catch(() => {
      saved.current = before; // not saved, so the next chance tries again
    });
  }, [id]);
  useEffect(() => () => void keep(), [keep]);

  const generate = useCallback(async (withFix = false) => {
    setDrafting(true);
    setError(null);
    try {
      await keep();
      const start = withFix ? fixFor(id) : null;
      const changes = start ? await fixChanges(start) : undefined;
      if (changes && !changes.files.length && !changes.commits.length) {
        throw new Error(`Nothing has changed in ${start!.cwd} yet. Finish the fix in the terminal first.`);
      }
      const e = await api.draft(id, changes);
      setDrafts((n) => n + 1);
      saved.current = e.draft || "";
      setEmail(e);
      setDraft(e.draft || "");
    } catch (err) {
      setError(err as Error);
    } finally {
      setDrafting(false);
    }
  }, [id, keep, setEmail]);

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
        if (!e.draft && aiEnabled && e.lane !== "fyi" && e.status !== "sent") void generate();
      })
      .catch((err) => setError(err as Error));
    return () => {
      open = false;
    };
  }, [id, aiEnabled, generate, setEmail, tries]);

  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  const send = useCallback(async () => {
    if (!draft.trim() || drafting || sending || sent) return;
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
      setError(err as Error);
    } finally {
      setSending(false);
    }
  }, [draft, drafting, id, sending, sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // ⌘↵ in the ask window or the command bar must not send the email behind it.
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !chatOpen && !commandOpen) {
        e.preventDefault();
        // After a send the next email opens by itself. A held or second press was meant for the last one.
        if (e.repeat || Date.now() - lastSent < 1700) return;
        void send();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, chatOpen, commandOpen]);

  if (!email) {
    return error ? <ErrorNote error={error} className="m-8" /> : <EmailSkeleton />;
  }

  return (
    <div className="mx-auto max-w-3xl px-5 py-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold text-fg">{email.subject}</h2>
          <div className="mt-1 text-sm text-muted">
            {email.from_name} <span className="text-subtle">&lt;{email.from_email}&gt;</span> · {timeAgo(email.received_at)}
          </div>
        </div>
        {email.lane !== "fyi" && <FixButton email={email} />}
        <Button variant="ghost" onClick={onArchive} title="Mark done (E)">
          <Archive className="h-4 w-4" /> Done
        </Button>
      </div>
      {email.reason && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-subtle">
          <Chip tone={email.lane === "urgent" ? "accent" : "default"}>{LANES.find((l) => l.id === email.lane)?.label}</Chip>
          {email.reason}
        </div>
      )}
      <div className="selectable mt-5 whitespace-pre-wrap rounded-xl border border-base bg-base-2 px-5 py-4 text-sm leading-relaxed text-fg">
        {email.body || email.snippet}
      </div>

      <div className="mt-6 rounded-xl border border-base bg-base-2 transition-colors duration-150 focus-within:border-accent/50">
        <div className="flex items-center gap-2 border-b border-base px-4 py-2.5">
          
          <span className="text-sm font-medium text-fg">Reply</span>
          <div className="flex flex-1 flex-wrap gap-1">
            {email.draft_sources.map((s) => (
              <Chip key={s} tone="accent">
                {s}
              </Chip>
            ))}
          </div>
          {!sent && fix && (
            <Button
              variant="secondary"
              className="px-2 py-1 text-xs"
              onClick={() => void generate(true)}
              disabled={drafting}
              title={`Sends what changed in ${fix.cwd} to your FundaOS server to write the reply`}
            >
              Reply with the fix
            </Button>
          )}
          {!sent && (
            <Button variant={draft || fix ? "ghost" : "secondary"} className="px-2 py-1 text-xs" onClick={() => void generate()} disabled={drafting}>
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
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void keep()}
            maxLength={20000}
            rows={10}
            placeholder="Write a reply…"
            className={cn("block w-full resize-y bg-transparent px-4 py-3 text-sm leading-relaxed text-fg placeholder:text-subtle focus:outline-none", drafts > 0 && "appear")}
          />
        )}
        {/* Stays on screen in a small window, so Send, "Sent" and any problem are always in view. */}
        <div className="sticky bottom-0 rounded-b-xl bg-base-2">
          <ErrorNote error={error} className="mx-4 mb-3" />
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
                <Button key="send" variant="primary" onClick={send} loading={sending} disabled={drafting || !draft.trim()}>
                  <Send className="h-4 w-4" /> Send <kbd className="ml-1 text-[10px] opacity-70">{modKey}↵</kbd>
                </Button>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
