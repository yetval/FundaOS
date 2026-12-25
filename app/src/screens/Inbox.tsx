import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Clock, PenLine, RefreshCw, Search, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import EmailDetail from "../components/inbox/EmailDetail";
import FixPane from "../components/inbox/FixPane";
import { focusIsFree, focusReply } from "../components/inbox/focusReply";
import Problem from "../components/inbox/Problem";
import { useSearch } from "../components/inbox/useSearch";
import Waiting, { Cleared } from "../components/inbox/Waiting";
import { Bone, Button, Kbd, PageHeader } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { ApiError, isOffline, type EmailSummary, type Lane, type SideView } from "../lib/api";
import { useChoice } from "../lib/access";
import { useApp } from "../lib/app";
import { changeEmail, fetchEmail, loadInbox, loadMail, placeOf, syncInbox, takeOut, useDraftState, useInbox, useMail, useMailGap, warmEmail, type EmailChange, type Place } from "../lib/inbox";
import { useKeptState } from "../lib/kept";
import { useKeys } from "../lib/keys";
import { problemText } from "../lib/mailErrors";
import { gapText } from "../lib/mailText";
import { dismiss, notify } from "../lib/notices";
import { loadPromises } from "../lib/promiseStore";
import { useReconnect } from "../lib/online";
import { useOutgoing } from "../lib/sending";
import { settingsLink } from "../lib/settings";
import { whenLabel } from "../lib/snooze";
import { cn, timeAgo } from "../lib/utils";
import { useFix, useFixRunning, watchFixes } from "../workspace/fixes";
import { composing, exact } from "../lib/fields";

const PLACES: { id: Place; label: string; empty: string }[] = [
  { id: "urgent", label: "Urgent", empty: "No urgent mail." },
  { id: "reply", label: "Reply", empty: "Nobody is waiting on a reply." },
  { id: "fyi", label: "FYI", empty: "No other mail." },
  { id: "snoozed", label: "Snoozed", empty: "Nothing snoozed." },
  { id: "sent", label: "Sent", empty: "No replies sent yet." },
  { id: "done", label: "Done", empty: "Nothing done yet." },
];
const SIDE: Place[] = ["snoozed", "sent", "done"];
const labelOf = (place: Place) => PLACES.find((p) => p.id === place)!.label;
/** Mail that isn't sorted yet waits with the replies, so it is never out of sight. */
const laneOf = (e: EmailSummary): Lane => e.lane ?? "reply";
const isOpen = (e: EmailSummary) => e.status === "new" || e.status === "drafted";
const EMPTY = "px-3.5 py-3 text-sm text-subtle";
const senderOf = (e: EmailSummary) => e.from_name || e.from_email || "Email";

export default function Inbox() {
  const { me, chatOpen, commandOpen } = useApp();
  const aiEnabled = Boolean(me?.server?.ai_enabled);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const emails = useInbox();
  const snoozed = useMail("snoozed");
  const [place, setPlace] = useKeptState<Place>("inbox:place", "urgent");
  const side = SIDE.includes(place) ? (place as SideView) : null;
  const sideMail = useMail(side ?? "snoozed");
  const [query, setQuery] = useKeptState("inbox:query", "");
  const { searching, results, error: searchError, again: searchAgain } = useSearch(query);
  const [problem, setProblem] = useState<{ error: Error; retry?: () => void } | null>(null);
  const error = problem?.error ?? null;
  const setError = useCallback((error: Error | null, retry?: () => void) => setProblem(error && { error, retry }), []);
  const [syncing, setSyncing] = useState(false);
  const gap = useMailGap();
  // Whether new mail was really looked for. Without that an empty lane says nothing about the founder's mail.
  const [checked, setChecked] = useState(false);
  // The last one is offered. When it is undone or its time is up, the one before it is, while its own time lasts.
  const [undos, setUndos] = useState<{ text: string; run: () => Promise<void>; until: number }[]>([]);
  const undo = undos.at(-1) ?? null;
  const settleUndo = (which: (typeof undos)[number]) => setUndos((all) => all.filter((u) => u !== which));
  // An email that was handled somewhere else meanwhile isn't in its lane any more, and doesn't open again.
  const [selectedId, select] = useKeptState<string | null>("inbox:open", null, (was) => params.get("id") ?? (side || query || !emails || emails.some((e) => e.id === was) ? was : null));
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const fix = useFix(selectedId);
  const singleKeys = useChoice("singleKeys");
  // Search results stay in the list when they are handled, so the open one is loaded again instead.
  const [handled, setHandled] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const opened = params.get("id");
  // Reply on Home leads straight to the box to write in.
  const [toReply, setToReply] = useState<string | null>(null);

  // Home and the brief open an email through the address. After that the choice lives here,
  // because address changes arrive a moment late and quick key presses would act on the old one.
  useEffect(() => {
    if (!opened) return;
    setQuery("");
    select(opened);
    setToReply(params.has("reply") ? opened : null);
    setParams({}, { replace: true });
    // A meeting or an older brief can point at mail that was sent, done or snoozed since.
    if (!emails?.some((e) => e.id === opened)) void fetchEmail(opened).then((e) => setPlace(placeOf(e)), () => undefined);
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      await syncInbox();
      setError(null);
      setChecked(true);
    } catch (e) {
      setError(e as Error);
      setChecked(false);
    } finally {
      setSyncing(false);
    }
  }, [setError]);

  useEffect(() => {
    void loadPromises().catch(() => undefined);
    watchFixes();
    void loadInbox().catch((e) => setError(e as Error));
    void sync();
  }, [sync, setError]);

  // Snoozed mail that came back to a lane is still in the older list of snoozed mail.
  const cameBack = Boolean(emails?.some((e) => snoozed?.some((s) => s.id === e.id)));
  useEffect(() => void loadMail("snoozed", true).catch(() => undefined), [cameBack]);
  const loadSide = useCallback(() => {
    if (side) void loadMail(side, true).catch((e) => setError(e as Error));
  }, [side, setError]);
  useEffect(loadSide, [loadSide]);
  useReconnect(() => {
    void sync();
    loadSide();
    if (searching) void searchAgain();
  });

  const counts = useMemo(() => {
    const c: Record<Lane, number> = { urgent: 0, reply: 0, fyi: 0 };
    for (const e of emails ?? []) c[laneOf(e)] += 1;
    return c;
  }, [emails]);
  // Nothing until the list is here: a 0 would say the mail was read.
  const countOf = (p: Place) => (p === "snoozed" ? snoozed?.length || null : p === "sent" || p === "done" ? null : emails && counts[p]);

  // When opening a specific email (from the brief), switch to its lane.
  useEffect(() => {
    if (searching) return;
    const e = emails?.find((x) => x.id === selectedId);
    if (e?.lane && e.lane !== place) setPlace(e.lane);
  }, [selectedId, emails, searching]); // eslint-disable-line react-hooks/exhaustive-deps

  const loaded = searching ? (results?.emails ?? null) : side ? sideMail : emails;
  const visible = searching || side ? (loaded ?? []) : (loaded ?? []).filter((e) => laneOf(e) === place);
  const selected = visible.findIndex((e) => e.id === selectedId);

  function changePlace(next: Place) {
    if (next === place && !searching && !selectedId) return;
    setQuery("");
    setPlace(next);
    select(null);
  }

  /** Leaves the search with its open result still open, wherever that lives. */
  function endSearch() {
    const e = visible[selected];
    if (e) setPlace(placeOf(e));
    else select(null);
    setQuery("");
  }

  function nextTo(id: string): EmailSummary | undefined {
    const at = visible.findIndex((e) => e.id === id);
    return visible[at + 1] ?? visible[at - 1];
  }

  /** The button that had the focus goes away with its email. The next row takes it, or the lane when that was the last. */
  function focusAfter(id: string) {
    if (focusIsFree()) return;
    const row = searching ? id : nextTo(id)?.id;
    window.setTimeout(() => {
      if (!focusIsFree()) return;
      const list = row && document.getElementById(`email-${row}`)?.querySelector("button");
      (list || document.querySelector<HTMLElement>("[role=tab][aria-selected=true]"))?.focus({ preventScroll: true });
    }, 60);
  }

  /** Takes a handled email off the list and opens the next one. Returns a way to put it back. */
  function leave(id: string) {
    if (searching) return () => undefined;
    const next = nextTo(id);
    const putBack = takeOut(id);
    // The founder may have opened another email since, for example while this one was sending.
    select((now) => (now === id ? (next?.id ?? null) : now));
    return putBack;
  }

  function refreshSearch() {
    if (!searching) return;
    setHandled((n) => n + 1);
    void searchAgain();
  }

  /** Every way of handling an email without a reply. Each can be undone for a few seconds. `what` is for when it didn't work. */
  function handle(email: EmailSummary, change: EmailChange, back: EmailChange, text: string, what: string) {
    dismiss(`change:${email.id}`);
    const next = nextTo(email.id)?.id ?? null;
    focusAfter(email.id);
    setSnoozing(null);
    const putBack = leave(email.id);
    const from = place;
    const toast = {
      text,
      until: Date.now() + 6000,
      run: async () => {
        settleUndo(toast);
        putBack();
        if (!searching) {
          setPlace(from);
          select(email.id);
        }
        try {
          await changeEmail(email.id, back);
          refreshSearch();
        } catch (e) {
          setError(e as Error, () => void toast.run());
        }
      },
    };
    setUndos((all) => [...all, toast]);
    changeEmail(email.id, change).then(refreshSearch, (e) => {
      putBack();
      settleUndo(toast);
      // Open again, unless the founder went on to something else.
      if (!searching) select((now) => (now === next ? email.id : now));
      notify({ key: `change:${email.id}`, text: `Couldn't ${what}. ${problemText(e as Error)}`, tone: "bad", retry: () => handleNow.current(email, change, back, text, what) });
    });
  }

  const handleNow = useRef(handle);
  handleNow.current = handle;

  const stateOf = (e: EmailSummary): EmailChange => ({ status: e.status, snoozed_until: e.snoozed_until });
  const openStatus = (e: EmailSummary) => (e.has_draft ? "drafted" : "new");

  function archive(e: EmailSummary | undefined) {
    if (e && isOpen(e) && !leavingNow(e)) handle(e, { status: "archived" }, stateOf(e), `${senderOf(e)} marked done${e.has_draft ? ". Your draft wasn't sent" : ""}`, `mark ${senderOf(e)} done`);
  }

  function snooze(e: EmailSummary, at: Date) {
    if (isOpen(e) && !leavingNow(e)) handle(e, { snoozed_until: at.toISOString() }, stateOf(e), `${senderOf(e)} snoozed until ${whenLabel(at)}`, `snooze ${senderOf(e)}`);
  }

  function bringBack(e: EmailSummary | undefined) {
    if (!e || (e.status !== "archived" && !e.snoozed)) return;
    handle(e, { status: openStatus(e), snoozed_until: null }, stateOf(e), `${senderOf(e)} moved to ${labelOf(e.lane ?? "reply")}`, `move ${senderOf(e)} back`);
  }

  function onSent(id: string) {
    leave(id);
    // The button that sent it is gone. Reading starts at the next one, unless the founder is somewhere else by now.
    window.setTimeout(() => focusIsFree() && document.getElementById("email-title")?.focus({ preventScroll: true }), 80);
  }

  // What search shows of a reply changes once it is out, or was taken back.
  const leaving = useOutgoing();
  const outgoing = leaving.length;
  /** Its reply is held or on its way, so it is settled already. */
  const leavingNow = (e: EmailSummary) => leaving.some((o) => o.email.id === e.id);
  const before = useRef(outgoing);
  useEffect(() => {
    if (outgoing < before.current && searching) void searchAgain();
    before.current = outgoing;
  }, [outgoing, searching, searchAgain]);

  useEffect(() => {
    if (!undos.length) return;
    const t = window.setTimeout(() => setUndos((all) => all.filter((u) => u.until > Date.now())), Math.max(0, Math.min(...undos.map((u) => u.until)) - Date.now()) + 20);
    return () => window.clearTimeout(t);
  }, [undos]);

  function move(by: number) {
    const next = visible[selected < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, selected + by))];
    if (!next) return;
    (document.activeElement as HTMLElement | null)?.blur();
    select(next.id);
    // Get the one after it ready too, so holding the key stays instant.
    const after = visible[visible.indexOf(next) + by];
    if (after) warmEmail(after.id);
  }

  // Where there is room for one of the two, the row that was pressed is out of sight now, and Back brings it into view again.
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => back.current?.offsetParent && focusIsFree() && back.current.focus({ preventScroll: true }), 80);
    return () => window.clearTimeout(t);
  }, [selectedId]);
  function toList() {
    const row = `email-${selectedId}`;
    select(null);
    window.setTimeout(() => document.getElementById(row)?.querySelector("button")?.focus(), 0);
  }

  function movePlace(by: number) {
    const next = PLACES[PLACES.findIndex((p) => p.id === place) + by];
    if (next) changePlace(next.id);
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
      ArrowRight: () => movePlace(1),
      ArrowLeft: () => movePlace(-1),
      r: () => void focusReply(),
      d: () => document.querySelector<HTMLButtonElement>("[data-draft]")?.click(),
      e: () => archive(visible[selected]),
      s: () => visible[selected] && isOpen(visible[selected]) && !leavingNow(visible[selected]) && setSnoozing(selectedId),
      u: () => bringBack(visible[selected]),
      z: () => void undo?.run(),
      "/": () => {
        field.current?.focus();
        field.current?.select();
      },
      Escape: () => (searching && !selectedId ? endSearch() : select(null)),
    },
    !chatOpen && !commandOpen,
  );

  function again() {
    void sync();
    loadSide();
  }

  const listError = searching ? searchError : error;
  const unconnected = error instanceof ApiError && error.code === "not_connected";
  const connect = () => navigate(settingsLink("gmail"));

  // Nothing to sort, search or open yet. Mail from an account that was connected before still shows below.
  if (unconnected && emails?.length === 0) {
    return (
      <div>
        <PageHeader title="Inbox" />
        <div className="mx-8 max-w-md">
          <p className="mb-4 text-sm leading-relaxed text-muted">See who needs a reply first.</p>
          <Button variant="primary" onClick={connect}>
            Link Gmail
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      <PageHeader
        title="Inbox"
        beside={
          <div className="flex gap-1" role="tablist" aria-label="Inbox lanes">
            {PLACES.map((p) => {
              const on = !searching && place === p.id;
              const count = countOf(p.id);
              return (
                <Fragment key={p.id}>
                  {p.id === "snoozed" && <span aria-hidden className="mx-1.5 my-1.5 w-px bg-[rgb(var(--border))]" />}
                  <button
                    role="tab"
                    aria-selected={on}
                    onClick={() => changePlace(p.id)}
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-2.5 py-1 text-sm font-medium transition-colors duration-150",
                      on ? "bg-base-3 text-fg" : "text-subtle hover:text-fg",
                    )}
                  >
                    {p.label}
                    {count !== null && <span className={cn("tabular text-xs", p.id === "urgent" && count > 0 && "font-medium text-accent")}>{count}</span>}
                  </button>
                </Fragment>
              );
            })}
          </div>
        }
        actions={
          <Button variant="ghost" onClick={sync} disabled={syncing} className="-mr-3">
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} /> Sync
          </Button>
        }
      />
      {error && !(emails && isOffline(error)) && (
        <div className="flex items-center gap-4 px-8 pb-3">
          {unconnected ? (
            <>
              <p className="text-sm text-muted">Gmail isn't linked.</p>
              <Button onClick={connect}>Link Gmail</Button>
            </>
          ) : (
            <Problem error={error} retry={problem?.retry ?? again} className="flex-1" />
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-4 px-8 pb-6">
        {/* The email and its fix need the room. The list is back once the fix is closed, or with Escape. */}
        <div className={cn("w-full shrink-0 flex-col min-[900px]:w-[360px]", fix ? "hidden min-[1800px]:flex" : selectedId ? "hidden min-[900px]:flex" : "flex")}>
          <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-base-2 pl-3.5 pr-3 text-subtle ring-[rgb(var(--ring))] focus-within:text-fg has-[input:focus-visible]:ring-1">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <input
              ref={field}
              role="searchbox"
              aria-label="Search your mail"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                select(null);
              }}
              onKeyDown={(e) => {
                if (composing(e)) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  endSearch();
                  e.currentTarget.blur();
                } else if (e.key === "ArrowDown" || e.key === "Enter") {
                  e.preventDefault();
                  // Results for an earlier spelling may still be up. Enter must not open one of those.
                  if (!searching || results?.query === query.trim()) move(1);
                }
              }}
              maxLength={200}
              {...exact}
              placeholder="Search mail"
              className="h-10 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
            />
            {query ? (
              <button onClick={endSearch} aria-label="Clear search" className="rounded-md p-1 hover:bg-base-3 hover:text-fg">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              singleKeys && <Kbd>/</Kbd>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loaded === null && !listError && <ListSkeleton />}
            {searching ? (
              <>
                <div role="status" className="sr-only">
                  {results && `${results.emails.length} found`}
                </div>
                {searchError && (
                  isOffline(searchError) ? <p className={EMPTY}>Search works again when your server is back.</p> : <Problem error={searchError} retry={() => void searchAgain()} />
                )}
                {!searchError && results?.emails.length === 0 && (
                  <div className={EMPTY}>
                    <p className="text-fg [overflow-wrap:anywhere]">
                      No mail matches “<bdi>{results.query}</bdi>”.
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed">Search starts about a week before you linked Gmail. Older mail is in Gmail.</p>
                  </div>
                )}
                {!searchError &&
                  visible.map((e) => (
                    <div key={e.id} id={`email-${e.id}`}>
                      <Row e={e} on={selectedId === e.id} onOpen={() => select(e.id)} aiEnabled={aiEnabled} showPlace />
                    </div>
                  ))}
                {!searchError && results?.more && <div className="px-8 py-4 text-xs text-subtle">Newest 50 shown.</div>}
              </>
            ) : (
              <>
                {gap && !side && <p className="px-3.5 pb-3 text-xs text-subtle">{gapText(gap)}</p>}
                {loaded !== null && visible.length === 0 && (
                  <div className={EMPTY}>
                    {side ? PLACES.find((p) => p.id === place)!.empty : syncing && (emails ?? []).every((e) => !e.lane) ? "Sorting your mail…" : error ? "No mail to show." : PLACES.find((p) => p.id === place)!.empty}
                  </div>
                )}
                {/* A handled email folds away. Switching lanes changes the whole list at once, and so does its first arrival. */}
                {loaded !== null && <AnimatePresence key={place} initial={false}>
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
                      <Row e={e} on={selectedId === e.id} onOpen={() => select(e.id)} aiEnabled={aiEnabled} />
                    </motion.div>
                  ))}
                </AnimatePresence>}
              </>
            )}
          </div>
        </div>
        {/* A new scroll area for each email, or the next one would open halfway down. */}
        <div key={selectedId ?? ""} className={cn("min-w-0 flex-1 scroll-pb-16 overflow-y-auto rounded-2xl bg-base-2", !selectedId && "hidden min-[900px]:block")}>
          {/* A small window, or a large zoom, has room for the list or the email. */}
          {selectedId && (
            <Button ref={back} variant="ghost" onClick={toList} className="ml-5 mt-4 min-[900px]:hidden">
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          )}
          {selectedId ? (
            <EmailDetail
              key={`${selectedId}:${handled}`}
              id={selectedId}
              aiEnabled={aiEnabled}
              reply={toReply === selectedId}
              snoozing={snoozing === selectedId}
              setSnoozing={(open) => setSnoozing(open ? selectedId : null)}
              onDone={archive}
              onSnooze={snooze}
              onReturn={bringBack}
              onSent={() => onSent(selectedId)}
            />
          ) : (
            !searching &&
            loaded !== null &&
            (visible.length > 0 ? (
              <Waiting emails={visible} place={place} onOpen={select} />
            ) : (
              !side && <Cleared place={place} counts={counts} checked={checked} onOpen={changePlace} />
            ))
          )}
        </div>
        {selectedId && fix && <FixPane emailId={selectedId} fix={fix} />}
      </div>

      <UndoToast label={undo?.text ?? null} onUndo={() => void undo?.run()} />
    </div>
  );
}

function Row({ e, on, onOpen, aiEnabled, showPlace = false }: { e: EmailSummary; on: boolean; onOpen: () => void; aiEnabled: boolean; showPlace?: boolean }) {
  const sent = e.status === "sent";
  const saving = useDraftState(e.id);
  const fixing = useFixRunning(e.id);
  const back = isOpen(e) && e.snoozed_until && !e.snoozed;
  return (
    <button
      onClick={onOpen}
      onMouseEnter={() => warmEmail(e.id)}
      aria-current={on}
      className={cn("block w-full rounded-xl px-3.5 py-3 text-left -outline-offset-2 transition-colors duration-150", on ? "bg-base-3" : "hover:bg-base-2")}
    >
      <div className="flex items-center gap-2">
        <span dir="auto" className="flex-1 truncate text-sm font-medium text-fg">{e.from_name || e.from_email}</span>
        <span className="shrink-0 text-2xs text-subtle">{timeAgo(sent ? e.sent_at : e.received_at)}</span>
      </div>
      <div dir="auto" className="mt-0.5 truncate text-sm text-muted">{e.subject || "(no subject)"}</div>
      <div dir={sent ? undefined : "auto"} className="mt-0.5 truncate text-sm text-subtle [overflow-wrap:anywhere]">
        {sent ? (
          <>
            You: <bdi>{e.sent_preview}</bdi>
          </>
        ) : (
          e.summary || e.snippet
        )}
      </div>
      {(showPlace || fixing || back || e.snoozed || ((e.has_draft || saving) && isOpen(e))) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
          {fixing && (
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-good" /> Fix running
            </span>
          )}
          {showPlace && !e.snoozed && <span>{labelOf(placeOf(e))}</span>}
          {(back || e.snoozed) && (
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" /> {back ? "Back from snooze" : `Until ${whenLabel(e.snoozed_until!)}`}
            </span>
          )}
          {(e.has_draft || saving) && isOpen(e) && (
            <span className="flex items-center gap-1">
              <PenLine className="h-3 w-3" /> {saving === "failed" ? "Not saved yet" : saving ? "Saving…" : aiEnabled ? "Draft ready" : "Reply saved"}
            </span>
          )}
        </div>
      )}
    </button>
  );
}

function ListSkeleton() {
  return (
    <div className="appear-late" aria-busy="true" aria-label="Loading your mail">
      {[52, 40, 60].map((w) => (
        <div key={w} className="space-y-2.5 px-3.5 py-4">
          <Bone style={{ width: `${w}%` }} />
          <Bone style={{ width: `${w + 25}%` }} />
          <Bone className="w-full" />
        </div>
      ))}
    </div>
  );
}
