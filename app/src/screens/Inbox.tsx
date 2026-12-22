import { AnimatePresence, motion } from "framer-motion";
import { Archive, CheckCircle2, Inbox as InboxIcon, RefreshCw, Send, Sparkles, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Chip, ErrorNote, PageHeader, Spinner } from "../components/ui";
import { api, ApiError, type EmailFull, type Lane } from "../lib/api";
import { useApp } from "../lib/app";
import { keepEmail, loadInbox, peekEmail, syncInbox, takeOut, useInbox, warmEmail } from "../lib/inbox";
import { cn, modKey, timeAgo } from "../lib/utils";
import { isDesktop } from "../workspace/catalog";
import { fixChanges, fixCommand, fixFor, rememberFix, repoPath, withFixTerminal } from "../workspace/fix";

const LANES: { id: Lane; label: string; hint: string }[] = [
  { id: "urgent", label: "Urgent", hint: "Needs you today" },
  { id: "reply", label: "Reply", hint: "A person is waiting" },
  { id: "fyi", label: "FYI", hint: "No reply needed" },
];

export default function Inbox() {
  const { me } = useApp();
  const [params, setParams] = useSearchParams();
  const emails = useInbox();
  const [lane, setLane] = useState<Lane>("urgent");
  const [error, setError] = useState<Error | null>(null);
  const [syncing, setSyncing] = useState(false);
  const selectedId = params.get("id");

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
    takeOut(id);
    select(next && next.id !== id ? next.id : null);
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Inbox"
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
              "flex items-center gap-2 rounded-full px-3 py-1 text-[13px] transition-colors duration-150",
              lane === l.id ? "bg-base-3 text-fg" : "text-subtle hover:text-fg",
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
            <div className="p-8 text-center text-sm text-subtle">{syncing && emails.length === 0 ? "Sorting your mail…" : error ? "No mail to show." : "Nothing here. Nice."}</div>
          )}
          {visible.map((e) => (
            <button
              key={e.id}
              onClick={() => select(e.id)}
              onMouseEnter={() => warmEmail(e.id)}
              className={cn(
                "block w-full border-b border-base px-5 py-3.5 text-left transition-colors",
                selectedId === e.id ? "bg-base-2" : "hover:bg-base-2",
              )}
            >
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-sm font-semibold text-fg">{e.from_name || e.from_email}</span>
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
      const { workspace } = await api.saveWorkspace(withFixTerminal(me, prompt, cwd, email.subject));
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
        variant="ghost"
        onClick={click}
        loading={busy}
        title={desktop ? "Open Claude Code in your repo with this bug as context" : "Copy a Claude Code command for this bug"}
      >
        <SquareTerminal className="h-4 w-4" /> {desktop ? "Fix in terminal" : copied ? "Command copied" : "Copy fix command"}
      </Button>
      {asking && (
        <form
          className="absolute right-0 top-full z-10 mt-2 w-80 rounded-xl bg-base-2 p-3 shadow-lg ring-1 ring-[rgb(var(--border))]"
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

function EmailDetail({ id, aiEnabled, onDone }: { id: string; aiEnabled: boolean; onDone: (id: string) => void }) {
  const [email, setEmailState] = useState<EmailFull | null>(() => peekEmail(id));
  const [draft, setDraft] = useState(() => peekEmail(id)?.draft || "");
  const [drafting, setDrafting] = useState(false);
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
    await api.patchEmail(id, { draft: typed.current }).catch(() => {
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
      saved.current = e.draft || "";
      setEmail(e);
      setDraft(e.draft || "");
    } catch (err) {
      setError(err as Error);
    } finally {
      setDrafting(false);
    }
  }, [id, keep, setEmail]);

  useEffect(() => {
    const before = saved.current;
    api
      .email(id)
      .then((e) => {
        // Typing started before this arrived, so what is on screen is newer.
        if (saved.current !== before || typed.current !== before) return;
        saved.current = e.draft || "";
        setEmail(e);
        setDraft(e.draft || "");
        if (!e.draft && aiEnabled && e.lane !== "fyi" && e.status !== "sent") void generate();
      })
      .catch((err) => setError(err as Error));
  }, [id, aiEnabled, generate, setEmail]);

  const send = useCallback(async () => {
    if (!draft.trim() || drafting || sending || sent) return;
    setSending(true);
    setError(null);
    try {
      done.current = true;
      await api.send(id, draft);
      setSent(true);
      setTimeout(() => onDone(id), 900);
    } catch (err) {
      done.current = false;
      setError(err as Error);
    } finally {
      setSending(false);
    }
  }, [draft, drafting, id, onDone, sending, sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // ⌘↵ in the ask window or the command bar must not send the email behind it.
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !chatOpen && !commandOpen) {
        e.preventDefault();
        void send();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, chatOpen, commandOpen]);

  async function archive() {
    await api.patchEmail(id, { status: "archived" }).catch(() => undefined);
    onDone(id);
  }

  if (!email) {
    return <div className="flex justify-center p-10">{error ? <ErrorNote error={error} /> : <Spinner />}</div>;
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
      <div className="selectable mt-5 whitespace-pre-wrap rounded-xl border border-base bg-base-2 px-5 py-4 text-sm leading-relaxed text-fg">
        {email.body || email.snippet}
      </div>

      <div className="mt-6 rounded-xl border border-accent/40 bg-base-2">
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
            <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => void generate()} disabled={drafting}>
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
            onBlur={() => void keep()}
            maxLength={20000}
            rows={10}
            placeholder="Write a reply…"
            className="block w-full resize-y bg-transparent px-4 py-3 text-sm leading-relaxed text-fg placeholder:text-subtle focus:outline-none"
          />
        )}
        {/* Next to the button that failed, so it's on screen in a small window too. */}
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
  );
}
