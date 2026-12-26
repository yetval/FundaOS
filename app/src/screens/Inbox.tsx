import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Clock, PenLine, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import EmailDetail from "../components/inbox/EmailDetail";
import FixPane from "../components/inbox/FixPane";
import { focusIsFree, focusReply } from "../components/inbox/focusReply";
import Problem from "../components/inbox/Problem";
import { useSearch } from "../components/inbox/useSearch";
import Waiting, { Cleared, Elsewhere, WaitingSkeleton } from "../components/inbox/Waiting";
import { Columns, Page, PageBar } from "../components/page";
import { MailRow, Skeleton } from "../components/rows";
import { Button, Card, IconButton, Kbd, RefreshIcon, Tab } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { ApiError, isOffline, type EmailSummary, type Lane, type SideView } from "../lib/api";
import { useChoice } from "../lib/access";
import { useApp } from "../lib/app";
import { changeEmail, fetchEmail, loadInbox, loadMail, placeOf, syncInbox, takeOut, useDraftState, useInbox, useMail, useMailGap, warmEmail, type EmailChange, type Place } from "../lib/inbox";
import { useKeptState } from "../lib/kept";
import { useKeys } from "../lib/keys";
import { problemText } from "../lib/mailErrors";
import { gapText } from "../lib/mailText";
import { LAYOUT } from "../lib/motion";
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
const EMPTY = "px-3 py-2.5 text-sm text-subtle";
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
  const [syncedAt, setSyncedAt] = useKeptState<number | null>("inbox:synced", null);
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
      setSyncedAt(Date.now());
    } catch (e) {
      setError(e as Error);
      setChecked(false);
    } finally {
      setSyncing(false);
    }
  }, [setError, setSyncedAt]);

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
  const countOf = (p: Place) => (p === "snoozed" ? snoozed?.length || undefined : p === "sent" || p === "done" ? undefined : emails && counts[p]);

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
    // Investor mail that was only opened gets its lane from the server now, see only_opened in api/app/services/inbox.py.
    const to = e.status === "archived" && e.lane === "fyi" && !e.reason ? "the inbox" : labelOf(e.lane ?? "reply");
    handle(e, { status: openStatus(e), snoozed_until: null }, stateOf(e), `${senderOf(e)} moved to ${to}`, `move ${senderOf(e)} back`);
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

  const lanes = (
    <div className="flex gap-1" role="tablist" aria-label="Inbox lanes">
      {PLACES.map((p) => (
        <Tab
          key={p.id}
          on={!searching && place === p.id}
          count={countOf(p.id)}
          onClick={() => changePlace(p.id)}
          className={cn(p.id === "snoozed" && "ml-3", p.id === "urgent" && counts.urgent > 0 && "[&>.tabular]:font-medium [&>.tabular]:text-accent")}
        >
          {p.label}
        </Tab>
      ))}
    </div>
  );

  // Nothing to sort, search or open yet. Mail from an account that was connected before still shows below.
  if (unconnected && emails?.length === 0) {
    return (
      <Page title="Inbox">
        <Columns
          side={
            <Card title="What will be here">
              <p className="text-sm text-muted">Your mail in three lanes: urgent, needs a reply, and the rest. Beside each email, what your other tools know about whoever wrote it.</p>
            </Card>
          }
        >
          <Card title="Your mail">
            <p className="mb-4 text-sm text-muted">See who needs a reply first.</p>
            <Button variant="primary" onClick={connect}>
              Link Gmail
            </Button>
          </Card>
        </Columns>
      </Page>
    );
  }

  const failed = error && !(emails && isOffline(error)) ? error : null;
  // The list can be out of sight, so what went wrong there is also said in a few words up here.
  const status = syncing ? "Syncing…" : failed ? <span title={problemText(failed)}>{unconnected ? "Gmail isn't linked" : problem?.retry ? "Couldn't put it back" : "Couldn't sync"}</span> : syncedAt && <Synced at={syncedAt} />;
  const elsewhere = !searching && !side && emails;

  return (
    <div className="flex h-full flex-col px-8 pb-6">
      <PageBar
        title="Inbox"
        left={lanes}
        status={status}
        actions={
          <IconButton label="Sync" title="Sync your mail" onClick={() => void sync()} disabled={syncing}>
            <RefreshIcon busy={syncing} />
          </IconButton>
        }
      />
      <div className="relative flex min-h-0 flex-1 gap-4">
        {/* The email and its fix need the room. The list is back once the fix is closed, or with Escape. It keeps its place
            meanwhile, and goes and comes in one move with the email. */}
        <div
          className={cn(
            "flex w-full shrink-0 flex-col transition-[opacity,translate,visibility] duration-200 min-[900px]:w-[max(300px,min(420px,32.6%))]",
            selectedId && "max-[900px]:hidden",
            fix && "min-[900px]:max-[1800px]:invisible min-[900px]:max-[1800px]:absolute min-[900px]:max-[1800px]:inset-y-0 min-[900px]:max-[1800px]:left-0 min-[900px]:max-[1800px]:-translate-x-6 min-[900px]:max-[1800px]:opacity-0",
          )}
        >
          <div className="mb-2 flex h-9 shrink-0 items-center gap-2 rounded-xl bg-base-2 px-3 text-subtle ring-[rgb(var(--ring))] focus-within:text-fg has-[input:focus-visible]:ring-1">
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
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
            />
            {query ? (
              <IconButton label="Clear search" onClick={endSearch} className="-mr-2">
                <X className="h-3.5 w-3.5" />
              </IconButton>
            ) : (
              singleKeys && <Kbd className="-mr-1">/</Kbd>
            )}
          </div>
          {failed &&
            (unconnected ? (
              <div className="flex items-center justify-between gap-4 py-1 pl-3">
                <p className="text-sm text-muted">Gmail isn't linked.</p>
                <Button size="sm" onClick={connect}>Link Gmail</Button>
              </div>
            ) : (
              <Problem error={failed} retry={problem?.retry ?? again} className="mb-2" />
            ))}
          {/* Its scrollbar is in the space beside it, so a long list is as wide as a short one. */}
          <div className="-mr-2 min-h-0 overflow-y-scroll">
            {loaded === null && !listError && <Skeleton row="mail" count={searching ? 3 : 4} label="Loading your mail" />}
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
                    <div key={e.id} id={`email-${e.id}`} className="pb-0.5">
                      <Row e={e} on={selectedId === e.id} onOpen={() => select(e.id)} aiEnabled={aiEnabled} showPlace />
                    </div>
                  ))}
                {!searchError && results?.more && <div className={cn(EMPTY, "text-xs")}>Newest 50 shown.</div>}
              </>
            ) : (
              <>
                {gap && !side && <p className="px-3 pb-2 pt-1 text-xs text-subtle">{gapText(gap)}</p>}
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
                      transition={LAYOUT}
                      className="overflow-hidden"
                    >
                      <div className="pb-0.5">
                        <Row e={e} on={selectedId === e.id} onOpen={() => select(e.id)} aiEnabled={aiEnabled} />
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>}
              </>
            )}
          </div>
          {/* Under a long list it stays in view. An empty lane says it in the pane, when there is one. */}
          {elsewhere && <Elsewhere place={place} emails={elsewhere} onOpen={changePlace} className={cn("ml-3 mt-3 shrink-0", !visible.length && "min-[900px]:hidden")} />}
        </div>
        <motion.div layout="position" layoutDependency={Boolean(fix)} transition={LAYOUT} className={cn("min-w-0 flex-1 overflow-hidden rounded-2xl bg-base-2", !selectedId && "hidden min-[900px]:block")}>
          {/* A new scroll area for each email, or the next one would open halfway down. Always with room for its scrollbar,
              so nothing at the right moves when an email is long. */}
          <div key={selectedId ?? ""} data-pane="" className="h-full overflow-y-scroll">
            {/* A small window, or a large zoom, has room for the list or the email. */}
            {selectedId && (
              <Button ref={back} variant="ghost" size="sm" onClick={toList} className="ml-3.5 mt-2 min-[900px]:hidden">
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
            )}
            {selectedId ? (
              <EmailDetail
                key={`${selectedId}:${handled}`}
                id={selectedId}
                aiEnabled={aiEnabled}
                reply={toReply === selectedId}
                fixing={Boolean(fix)}
                snoozing={snoozing === selectedId}
                setSnoozing={(open) => setSnoozing(open ? selectedId : null)}
                onDone={archive}
                onSnooze={snooze}
                onReturn={bringBack}
                onSent={() => onSent(selectedId)}
              />
            ) : (
              !searching &&
              (loaded === null ? (
                !side && !listError && <WaitingSkeleton />
              ) : visible.length > 0 ? (
                <Waiting emails={visible} place={place} onOpen={select} />
              ) : (
                !side && <Cleared place={place} emails={emails ?? []} checked={checked} onOpen={changePlace} />
              ))
            )}
          </div>
        </motion.div>
        {selectedId && fix && <FixPane emailId={selectedId} fix={fix} />}
      </div>

      <UndoToast label={undo?.text ?? null} onUndo={() => void undo?.run()} />
    </div>
  );
}

/** When the mail was last read. It counts on while the screen stays open. */
function Synced({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return <>Synced {timeAgo(new Date(at).toISOString())}</>;
}

function Row({ e, on, onOpen, aiEnabled, showPlace = false }: { e: EmailSummary; on: boolean; onOpen: () => void; aiEnabled: boolean; showPlace?: boolean }) {
  const sent = e.status === "sent";
  const saving = useDraftState(e.id);
  const fixing = useFixRunning(e.id);
  const back = isOpen(e) && e.snoozed_until && !e.snoozed;
  const draft = (e.has_draft || saving) && isOpen(e);
  return (
    <MailRow
      name={senderOf(e)}
      time={timeAgo(sent ? e.sent_at : e.received_at)}
      subject={e.subject || "(no subject)"}
      preview={(sent ? e.sent_preview : e.summary || e.snippet) ?? ""}
      mine={sent}
      on={on}
      onOpen={onOpen}
      onHover={() => warmEmail(e.id)}
      extra={
        (showPlace || fixing || back || e.snoozed || draft) && (
          <>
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
            {draft && (
              <span className="flex items-center gap-1">
                <PenLine className="h-3 w-3" /> {saving === "failed" ? "Not saved yet" : saving ? "Saving…" : aiEnabled ? "Draft ready" : "Reply saved"}
              </span>
            )}
          </>
        )
      }
    />
  );
}
