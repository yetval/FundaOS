import { AnimatePresence, motion } from "framer-motion";
import { Clock, PenLine, RefreshCw, Search, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import EmailDetail from "../components/inbox/EmailDetail";
import { useSearch } from "../components/inbox/useSearch";
import { Bone, Button, ErrorNote, Kbd, PageHeader } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { ApiError, isOffline, type EmailSummary, type Lane, type SideView } from "../lib/api";
import { useApp } from "../lib/app";
import { changeEmail, fetchEmail, loadInbox, loadMail, placeOf, refreshMail, syncInbox, takeOut, useInbox, useMail, warmEmail, type EmailChange, type Place } from "../lib/inbox";
import { useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import { settingsLink } from "../lib/settings";
import { whenLabel } from "../lib/snooze";
import { cn, timeAgo, modKey } from "../lib/utils";

const PLACES: { id: Place; label: string; hint: string; empty: string }[] = [
  { id: "urgent", label: "Urgent", hint: "Needs you today", empty: "Nothing here. Nice." },
  { id: "reply", label: "Reply", hint: "A person is waiting", empty: "Nothing here. Nice." },
  { id: "fyi", label: "FYI", hint: "No reply needed", empty: "Nothing here. Nice." },
  { id: "snoozed", label: "Snoozed", hint: "Hidden until later", empty: "Nothing snoozed. Press S on an email to hide it until later." },
  { id: "sent", label: "Sent", hint: "Replies you sent", empty: "Replies you send show up here." },
  { id: "done", label: "Done", hint: "Marked done", empty: "Email you mark done shows up here." },
];
const SIDE: Place[] = ["snoozed", "sent", "done"];
const labelOf = (place: Place) => PLACES.find((p) => p.id === place)!.label;
const isOpen = (e: EmailSummary) => e.status === "new" || e.status === "drafted";
const senderOf = (e: EmailSummary) => e.from_name || e.from_email || "Email";

export default function Inbox() {
  const { me, chatOpen, commandOpen } = useApp();
  const aiEnabled = Boolean(me?.server?.ai_enabled);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const emails = useInbox();
  const snoozed = useMail("snoozed");
  const [place, setPlace] = useState<Place>("urgent");
  const side = SIDE.includes(place) ? (place as SideView) : null;
  const sideMail = useMail(side ?? "snoozed");
  const [query, setQuery] = useState("");
  const { searching, results, error: searchError, again: searchAgain } = useSearch(query);
  const [error, setError] = useState<Error | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [undo, setUndo] = useState<{ text: string; run: () => Promise<void> } | null>(null);
  const [selectedId, select] = useState<string | null>(() => params.get("id"));
  const [snoozing, setSnoozing] = useState<string | null>(null);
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

  // Snoozed mail leaves its list as it comes back to a lane, so the two are read together.
  useEffect(() => void loadMail("snoozed", true).catch(() => undefined), [emails]);
  const loadSide = useCallback(() => {
    if (side) void loadMail(side, true).catch((e) => setError(e as Error));
  }, [side]);
  useEffect(loadSide, [loadSide]);
  useReconnect(() => {
    void sync();
    loadSide();
    if (searching) void searchAgain();
  });

  const counts = useMemo(() => {
    const c: Record<Lane, number> = { urgent: 0, reply: 0, fyi: 0 };
    for (const e of emails ?? []) if (e.lane) c[e.lane] += 1;
    return c;
  }, [emails]);
  const countOf = (p: Place) => (p === "snoozed" ? snoozed?.length || null : p === "sent" || p === "done" ? null : counts[p]);

  // When opening a specific email (from the brief), switch to its lane.
  useEffect(() => {
    if (searching) return;
    const e = emails?.find((x) => x.id === selectedId);
    if (e?.lane && e.lane !== place) setPlace(e.lane);
  }, [selectedId, emails, searching]); // eslint-disable-line react-hooks/exhaustive-deps

  const loaded = searching ? (results?.emails ?? null) : side ? sideMail : emails;
  const visible = searching || side ? (loaded ?? []) : (loaded ?? []).filter((e) => e.lane === place);
  const selected = visible.findIndex((e) => e.id === selectedId);

  function changePlace(next: Place) {
    if (next === place && !searching) return;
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

  /** Takes a handled email off the list and opens the next one. Returns a way to put it back. */
  function leave(id: string) {
    if (searching) return () => undefined;
    const idx = visible.findIndex((e) => e.id === id);
    const next = visible[idx + 1] ?? visible[idx - 1];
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

  /** Every way of handling an email without a reply. Each can be undone for a few seconds. */
  function handle(email: EmailSummary, change: EmailChange, back: EmailChange, text: string) {
    setSnoozing(null);
    const putBack = leave(email.id);
    const from = place;
    const toast = {
      text,
      run: async () => {
        setUndo(null);
        putBack();
        if (!searching) {
          setPlace(from);
          select(email.id);
        }
        try {
          await changeEmail(email.id, back);
          refreshSearch();
        } catch (e) {
          setError(e as Error);
        }
      },
    };
    setUndo(toast);
    changeEmail(email.id, change).then(refreshSearch, (e) => {
      putBack();
      setUndo((now) => (now === toast ? null : now));
      setError(e as Error);
    });
  }

  const stateOf = (e: EmailSummary): EmailChange => ({ status: e.status, snoozed_until: e.snoozed_until });
  const openStatus = (e: EmailSummary) => (e.has_draft ? "drafted" : "new");

  function archive(e: EmailSummary | undefined) {
    if (e && isOpen(e)) handle(e, { status: "archived" }, stateOf(e), `${senderOf(e)} marked done${e.has_draft ? ". Your draft wasn't sent" : ""}`);
  }

  function snooze(e: EmailSummary, at: Date) {
    if (isOpen(e)) handle(e, { snoozed_until: at.toISOString() }, stateOf(e), `${senderOf(e)} snoozed until ${whenLabel(at)}`);
  }

  function bringBack(e: EmailSummary | undefined) {
    if (!e || (e.status !== "archived" && !e.snoozed)) return;
    handle(e, { status: openStatus(e), snoozed_until: null }, stateOf(e), `${senderOf(e)} moved to ${labelOf(e.lane ?? "reply")}`);
  }

  function onSent(id: string) {
    leave(id);
    // The button that sent it is gone. Reading starts at the next one.
    window.setTimeout(() => document.getElementById("email-title")?.focus({ preventScroll: true }), 80);
    refreshMail();
    refreshSearch();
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
      r: () => document.getElementById("reply")?.focus(),
      d: () => document.querySelector<HTMLButtonElement>("[data-draft]")?.click(),
      e: () => archive(visible[selected]),
      s: () => visible[selected] && isOpen(visible[selected]) && setSnoozing(selectedId),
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

  const listError = searching ? searchError : error;
  const unconnected = error instanceof ApiError && error.code === "not_connected";
  const connect = () => navigate(settingsLink("gmail"));

  // Nothing to sort, search or open yet. Mail from an account that was connected before still shows below.
  if (unconnected && emails?.length === 0) {
    return (
      <div>
        <PageHeader title="Inbox" />
        <div className="mx-8 max-w-md">
          <p className="mb-4 text-sm leading-relaxed text-muted">Link Gmail to see who needs a reply first, with a draft for each. Nothing sends until you press Send.</p>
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
                    title={p.hint}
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
              <p className="text-sm text-muted">Gmail isn't linked, so no new mail arrives.</p>
              <Button onClick={connect}>Link Gmail</Button>
            </>
          ) : (
            <ErrorNote error={error} className="flex-1" />
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-4 px-8 pb-6">
        <div className="flex w-[360px] shrink-0 flex-col">
          <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-base-2 pl-3.5 pr-3 text-subtle focus-within:text-fg">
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
                if (e.nativeEvent.isComposing) return;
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
              autoComplete="off"
              spellCheck={false}
              placeholder="Search all mail"
              className="h-10 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
            />
            {query ? (
              <button onClick={endSearch} aria-label="Clear search" className="rounded-md p-1 hover:bg-base-3 hover:text-fg">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <Kbd>/</Kbd>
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
                  <div className="p-8 text-center text-sm text-subtle">
                    {isOffline(searchError) ? "Search works again when your server is back." : searchError.message}
                  </div>
                )}
                {!searchError && results?.emails.length === 0 && (
                  <div className="p-8 text-center text-sm text-subtle">
                    <p className="text-fg [overflow-wrap:anywhere]">No mail matches “{results.query}”.</p>
                    <p className="mt-1.5 text-xs leading-relaxed">Search looks at names, subjects and text in the mail FundaOS has synced, sent and done included.</p>
                  </div>
                )}
                {!searchError &&
                  visible.map((e) => (
                    <div key={e.id} id={`email-${e.id}`}>
                      <Row e={e} on={selectedId === e.id} onOpen={() => select(e.id)} aiEnabled={aiEnabled} showPlace />
                    </div>
                  ))}
                {!searchError && results?.more && <div className="px-8 py-4 text-xs text-subtle">These are the newest 50. Add a word to narrow it down.</div>}
              </>
            ) : (
              <>
                {loaded !== null && visible.length === 0 && (
                  <div className="p-8 text-center text-sm text-subtle">
                    {side ? PLACES.find((p) => p.id === place)!.empty : syncing && (emails ?? []).every((e) => !e.lane) ? "Sorting your mail…" : error ? "No mail to show." : "Nothing here. Nice."}
                  </div>
                )}
                {/* A handled email folds away. Switching lanes changes the whole list at once. */}
                <AnimatePresence key={place} initial={false}>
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
                </AnimatePresence>
              </>
            )}
          </div>
        </div>
        {/* A new scroll area for each email, or the next one would open halfway down. */}
        <div key={selectedId ?? ""} className="min-w-0 flex-1 overflow-y-auto rounded-2xl bg-base-2">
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
              onSendFailed={setError}
            />
          ) : (
            !searching &&
            loaded !== null &&
            (visible.length > 0 ? (
              <Start next={visible[0]} count={visible.length} place={place} onOpen={() => move(1)} />
            ) : (
              !side && <Clear place={place} counts={counts} onOpen={changePlace} />
            ))
          )}
        </div>
      </div>

      <UndoToast label={undo?.text ?? null} onUndo={() => void undo?.run()} />
    </div>
  );
}

function Row({ e, on, onOpen, aiEnabled, showPlace = false }: { e: EmailSummary; on: boolean; onOpen: () => void; aiEnabled: boolean; showPlace?: boolean }) {
  const sent = e.status === "sent";
  const back = isOpen(e) && e.snoozed_until && !e.snoozed;
  return (
    <button
      onClick={onOpen}
      onMouseEnter={() => warmEmail(e.id)}
      aria-current={on}
      className={cn("block w-full rounded-xl px-3.5 py-3 text-left -outline-offset-2 transition-colors duration-150", on ? "bg-base-3" : "hover:bg-base-2")}
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-sm font-medium text-fg">{e.from_name || e.from_email}</span>
        <span className="shrink-0 text-2xs text-subtle">{timeAgo(sent ? e.sent_at : e.received_at)}</span>
      </div>
      <div className="mt-0.5 truncate text-sm text-muted">{e.subject || "(no subject)"}</div>
      <div className="mt-0.5 truncate text-sm text-subtle [overflow-wrap:anywhere]">{sent ? `You: ${e.sent_preview}` : e.summary || e.snippet}</div>
      {(showPlace || back || e.snoozed || (e.has_draft && isOpen(e))) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
          {showPlace && !e.snoozed && <span>{labelOf(placeOf(e))}</span>}
          {(back || e.snoozed) && (
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" /> {back ? "Back from snooze" : `Until ${whenLabel(e.snoozed_until!)}`}
            </span>
          )}
          {e.has_draft && isOpen(e) && (
            <span className="flex items-center gap-1">
              <PenLine className="h-3 w-3" /> {aiEnabled ? "Draft ready" : "Reply saved"}
            </span>
          )}
        </div>
      )}
    </button>
  );
}

const SHORTCUTS: [string[], string][] = [
  [["↑", "↓"], "Move"],
  [["←", "→"], "Lanes"],
  [["R"], "Reply"],
  [["D"], "Draft"],
  [[`${modKey}↵`], "Send"],
  [["E"], "Done"],
  [["S"], "Snooze"],
  [["U"], "Back to inbox"],
  [["/"], "Search"],
];

const WAITING: Partial<Record<Place, (n: number) => string>> = {
  urgent: (n) => `${n} urgent ${n === 1 ? "email" : "emails"}`,
  reply: (n) => `${n} ${n === 1 ? "person is" : "people are"} waiting on a reply`,
  fyi: (n) => `${n} to skim, no reply needed`,
};

/** Before anything is open: how much is here, the way in, and the keys that make it quick. */
function Start({ next, count, place, onOpen }: { next: EmailSummary; count: number; place: Place; onOpen: () => void }) {
  const title = WAITING[place]?.(count);
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      {title && (
        <>
          <h2 className="text-2xl font-medium tracking-[-0.025em] text-fg">{title}</h2>
          <p className="mt-1.5 text-sm text-subtle">{senderOf(next)} is first</p>
          <Button className="mt-5" onClick={onOpen}>
            Open
          </Button>
        </>
      )}
      <dl aria-label="Shortcuts" className="mt-12 flex max-w-md flex-wrap justify-center gap-x-5 gap-y-2.5 text-xs text-subtle">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={what} className="flex items-center gap-1.5">
            <dt className="flex gap-0.5">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** An empty lane: someone is still waiting in another one, or the founder is done. */
function Clear({ place, counts, onOpen }: { place: Place; counts: Record<Lane, number>; onOpen: (place: Place) => void }) {
  const other = (["urgent", "reply"] as const).find((lane) => lane !== place && counts[lane] > 0);
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      <h2 className="text-2xl font-medium tracking-[-0.025em] text-fg">{!other ? "All clear" : place === "urgent" ? "Nothing urgent" : "Nothing here"}</h2>
      <p className="mt-1.5 text-sm text-subtle">{other ? WAITING[other]!(counts[other]) : "No mail is waiting on you"}</p>
      {other && (
        <Button className="mt-5" onClick={() => onOpen(other)}>
          Show {counts[other] === 1 ? "it" : "them"}
        </Button>
      )}
    </div>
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
