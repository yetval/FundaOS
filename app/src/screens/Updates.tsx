import { CheckCircle2, ChevronLeft, Plus, Send } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Columns, Page } from "../components/page";
import { Pair, Pairs, Skeleton } from "../components/rows";
import { areaClass, Button, Card, ErrorNote, fieldClass, pickFieldClass, tabClass, TextButton, Working } from "../components/ui";
import { api, isOffline, type Investor, type InvestorUpdate } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useGrow } from "../lib/grow";
import { settingsFor } from "../lib/mailErrors";
import { settingsLink } from "../lib/settings";
import { useReconnect } from "../lib/online";
import type { Plan } from "../lib/runway";
import { loadPlan } from "../lib/runwayPlan";
import { textOf, unsettled, type Typed } from "../lib/updateDrafts";
import { drafts, dropUpdate, putUpdate, useUpdateDraft } from "../lib/updateSaver";
import { blank, cashLines, hasCash, nextPart, numbersMissing, numbersUsed, partsLeft, suggested, undecided, unfilled, withCash, withoutCash, type UpdateFacts } from "../lib/updates";
import { useAsync } from "../lib/useAsync";
import { cn, parseEmails } from "../lib/utils";
import { useRaise } from "../workspace/panels/RolePanels";
import { exact } from "../lib/fields";
import { monthName, when } from "../lib/format";

/** Brings the line with this character into view. Moving the cursor from code doesn't scroll. */
function reveal(box: HTMLTextAreaElement, at: number) {
  const page = box.closest("main");
  if (!page) return;
  const look = getComputedStyle(box);
  const copy = document.createElement("div");
  copy.style.cssText = `position:absolute;visibility:hidden;box-sizing:border-box;width:${box.offsetWidth}px;padding:${look.padding};border:${look.border};font:${look.font};letter-spacing:${look.letterSpacing};white-space:pre-wrap;overflow-wrap:break-word`;
  const mark = document.createElement("span");
  mark.textContent = ".";
  copy.append(box.value.slice(0, at), mark);
  document.body.append(copy);
  const top = box.getBoundingClientRect().top + mark.offsetTop;
  copy.remove();
  const seen = page.getBoundingClientRect();
  if (top < seen.top + 48) page.scrollBy({ top: top - seen.top - 48 });
  else if (top > seen.bottom - 144) page.scrollBy({ top: top - seen.bottom + 144 }); // above the row with Send
}

const newest = (list: InvestorUpdate[]) => list.find((u) => u.status === "draft") ?? list[0] ?? null;

export default function Updates() {
  const { me } = useApp();
  const [params, setParams] = useSearchParams();
  // The card on Home shows the same list.
  const { data, error: loadError, reload } = useAsync("updates", () => api.updates());
  const updates = data?.updates ?? null;
  const [picked, setPicked] = useState<number | null>(() => Number(params.get("id")) || null);
  // Always the row in the list, never a copy of it: one that was sent meanwhile must not look like a draft.
  const current = updates && (updates.find((u) => u.id === picked) ?? newest(updates));
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const started = useRef(false);
  // Written just now, so the keyboard starts in it.
  const [fresh, setFresh] = useState<number | null>(null);
  const investors = useRaise().data?.investors ?? [];
  const plan = useAsync("runway-plan", loadPlan).data;

  // The one that opened stays open, also when it is sent and another draft is waiting.
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (picked === null && currentId !== null) setPicked(currentId);
  }, [picked, currentId]);

  useEffect(() => drafts.resume(), []);
  useReconnect(drafts.resume);

  async function generate() {
    setGenerating(true);
    setError(null);
    try {
      if (current) await drafts.save(current.id); // so the server knows that it was typed in
      const u = await api.generateUpdate();
      setPicked(u.id);
      setFresh(u.id);
      putUpdate(u);
      if (!cache.peek("updates")) await reload();
    } catch (e) {
      setError(e as Error);
      void reload(); // it can have worked without an answer
    } finally {
      setGenerating(false);
    }
  }

  // Asked for from Home or the command bar, which can happen while this screen is already open.
  const wanted = params.has("new");
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    setParams({}, { replace: true });
    void generate().finally(() => (started.current = false));
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  const versions = updates && updates.length > 1 && (
    <select value={current?.id ?? ""} onChange={(e) => setPicked(Number(e.target.value))} aria-label="Version" className={cn(pickFieldClass, "w-auto max-w-64")}>
      {updates.map((u) => (
        <option key={u.id} value={u.id}>
          {u.period} · {u.status === "sent" ? "sent" : "draft"} · {when(u.created_at)}
        </option>
      ))}
    </select>
  );
  const bar = {
    title: "Investor update",
    left: (
      <Link to="/raise" className={cn(tabClass(false), "gap-1 pl-1.5")}>
        <ChevronLeft aria-hidden className="h-4 w-4" /> Investors
      </Link>
    ),
    actions: current && (
      <>
        {versions}
        <Button size="sm" variant="ghost" onClick={generate} disabled={generating}>
          Start a new draft
        </Button>
      </>
    ),
  };
  const month = monthName(new Date());
  const failed = (
    <>
      <ErrorNote error={isOffline(loadError) ? "Your updates show up here when the server is back." : loadError} action={{ label: "Try again", run: () => void reload() }} className="mb-3" />
      <ErrorNote error={error} className="mb-3" />
    </>
  );
  if (current && !generating)
    return (
      <Page {...bar}>
        <Editor key={current.id} update={current} fresh={current.id === fresh} investors={investors} plan={plan} demo={Boolean(me?.server?.demo_mode)} failed={failed} />
      </Page>
    );
  // Without one there is nothing to edit. The card on Investors says what a new one starts with.
  if (updates && !current && !generating && !wanted && !error) return <Navigate to="/raise" replace state={{ update: true }} />;
  return (
    <Page {...bar}>
      <Columns keep side={!error && !loadError && <Card title="Numbers used"><Skeleton row="pair" count={4} label="Loading the numbers" /></Card>}>
        <Card title={`${month} update`}>
          {failed}
          {generating || wanted ? (
            <Working className="min-h-8 text-sm text-muted">Reading your numbers and what shipped…</Working>
          ) : !updates && !loadError ? (
            <Skeleton row="line" count={6} label="Loading your update" />
          ) : (
            error && (
              <Button variant="primary" onClick={generate}>
                Draft the update
              </Button>
            )
          )}
        </Card>
      </Columns>
    </Page>
  );
}

function Editor({ update, fresh, investors, plan, demo, failed }: { failed: ReactNode; demo: boolean; update: InvestorUpdate; fresh: boolean; investors: Investor[]; plan: Plan | null }) {
  const draft = useUpdateDraft(update.id);
  const { subject, body, to } = textOf(update, draft);
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const sent = update.status === "sent";
  // An earlier try that isn't settled.
  const open = unsettled(update, draft);
  const locked = sent || draft.sending || draft.writing || open?.how === "not_saved";
  const { valid: list, invalid } = parseEmails(to);
  const left = sent ? [] : unfilled(body);
  const empty = sent ? null : blank(subject, body);
  const ready = list.length > 0 && invalid.length === 0 && left.length === 0 && !empty;
  const facts: UpdateFacts = update.metrics || {};
  const cashIn = hasCash(body);
  const figures = numbersUsed(body, facts);
  const missing = sent ? [] : numbersMissing(facts, cashIn);
  const cash = sent ? null : cashLines(facts, plan, new Date(update.created_at));
  const heldBack = facts.held_back ?? [];
  const offers = locked ? [] : suggested(investors, list);
  const deciding = sent ? [] : undecided(investors, list);
  const type = (change: Partial<Typed>) => drafts.type(update, change);
  /** Saves when a field is left. Nothing happens when nothing changed. */
  const leave = () => void drafts.save(update.id);
  // A shortcut leaves the page without leaving the field, so what was typed is saved on the way out.
  useEffect(() => drafts.watch(update.id), [update.id]);
  useGrow(box, body);
  const subjectBox = useRef<HTMLInputElement>(null);
  const toBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) subjectBox.current?.focus();
  }, [fresh]);

  // Tab goes from one [part] to the next. After the last one, or after Esc, it leaves the box as it does anywhere else.
  const leaving = useRef(false);
  function select(part: { start: number; end: number }) {
    box.current!.setSelectionRange(part.start, part.end);
    reveal(box.current!, part.start);
  }
  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape") leaving.current = true;
    else if (e.key !== "Tab" && e.key !== "Shift") leaving.current = false;
    if (e.key !== "Tab" || leaving.current || e.metaKey || e.ctrlKey || e.altKey) return;
    const part = nextPart(body, { start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd }, e.shiftKey);
    if (!part) return;
    e.preventDefault();
    select(part);
  }
  /** Coming in with the keyboard starts at the first part, or at the last one when coming back. */
  const byPointer = useRef(false);
  function onEnter(e: React.FocusEvent<HTMLTextAreaElement>) {
    leaving.current = false;
    const from = e.relatedTarget;
    if (byPointer.current || !from) return;
    const back = Boolean(e.currentTarget.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
    const part = back ? nextPart(body, { start: body.length + 1, end: body.length }, true) : nextPart(body, { start: 0, end: 0 });
    if (part) select(part);
  }
  function add(email: string) {
    const before = to.trim().replace(/[,;]$/, "");
    type({ to: before ? `${before}, ${email}` : email });
    leave();
    toBox.current?.focus();
  }

  // Asking first swaps the buttons, so the keyboard is taken along.
  const sendButton = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLSpanElement>(null);
  function cancel() {
    flushSync(() => setConfirming(false));
    sendButton.current?.focus();
  }
  const wasSending = useRef(false);
  useEffect(() => {
    if (wasSending.current && !draft.sending) (sent ? done : sendButton).current?.focus();
    wasSending.current = draft.sending;
  }, [draft.sending, sent]);
  // The row with Send covers the bottom of the window, so the line being typed stops above it.
  useEffect(() => {
    const page = box.current?.closest("main");
    if (!page) return;
    page.style.scrollPaddingBottom = "6rem";
    return () => void (page.style.scrollPaddingBottom = "");
  }, []);

  const navigate = useNavigate();
  const fix = settingsFor(draft.sendError);
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState<"asking" | "busy" | Error | null>(null);
  async function remove() {
    setDeleting("busy");
    try {
      await api.deleteUpdate(update.id);
      dropUpdate(update.id);
    } catch (e) {
      setDeleting(e as Error);
    }
  }
  const notSent = draft.sendError?.message;
  const problem = (notSent && open && notSent !== open.text ? `${notSent} ${open.text}` : notSent ?? open?.text) ?? (draft.save === "waiting" ? "Not saved yet. It saves when the server answers." : draft.save === "refused" ? `Not saved. ${draft.error?.message}` : null);
  const id = (name: string) => `update-${update.id}-${name}`;
  const label = "mb-1.5 block text-xs font-medium text-subtle";
  const leftOut = heldBack.length > 0 && (
    <Card title="Left out">
      {heldBack.map((h) => (
        <div key={h.title} className="text-sm [&+&]:mt-3">
          <p className="text-fg">{h.title}</p>
          <p className="text-xs text-subtle">
            {h.who || "A customer"} {sent ? "said it was still broken" : "still says it's broken"}.{" "}
            <Link to={`/inbox?id=${encodeURIComponent(h.email_id)}`} className="hit text-muted underline underline-offset-4 hover:text-fg">
              Open the email
            </Link>
          </p>
        </div>
      ))}
    </Card>
  );
  return (
    <Columns
      // What was left out fills the third column of a wide window. Without it, the text keeps two thirds.
      keep={!leftOut}
      extra={leftOut}
      side={
        <>
          {!sent && !figures.length && !missing.length && !cash && (
            <Card title="Numbers used">
              <p className="text-sm text-subtle">
                None in the text.{" "}
                {facts.connected === false && <TextButton onClick={() => navigate(settingsLink("stripe"))}>Link Stripe</TextButton>}
              </p>
            </Card>
          )}
          {(figures.length > 0 || missing.length > 0 || cash) && (
            <Card title="Numbers used">
              <Pairs className="max-w-[440px]">
                {figures.map(([name, value]) => (
                  <Pair key={name} label={name}>
                    {value}
                  </Pair>
                ))}
              </Pairs>
              {cash && (
                <label className="mt-3 flex min-h-7 w-fit items-center gap-2 text-sm text-fg">
                  <input
                    type="checkbox"
                    checked={cashIn}
                    disabled={locked}
                    onChange={(e) => {
                      type({ body: e.target.checked ? withCash(body, cash) : withoutCash(body) });
                      leave();
                    }}
                    className="h-4 w-4 accent-[rgb(var(--fg))] dark:[color-scheme:dark]"
                  />
                  Tell them cash and runway
                </label>
              )}
              {missing.map((note) => (
                <p key={note} className="mt-3 text-xs text-subtle">
                  {note}
                </p>
              ))}
            </Card>
          )}
        </>
      }
    >
    <Card title={`${update.period} update`}>
      {failed}
      <label htmlFor={id("subject")} className={label}>
        Subject
      </label>
      <input
        id={id("subject")}
        ref={subjectBox}
        value={subject}
        onChange={(e) => type({ subject: e.target.value })}
        onBlur={leave}
        disabled={locked}
        className={cn(fieldClass, "text-lg font-medium")}
      />
      <label htmlFor={id("to")} className={cn(label, "mt-5")}>
        To, each in Bcc
      </label>
      <input
        {...exact}
        id={id("to")}
        ref={toBox}
        value={to}
        onChange={(e) => type({ to: e.target.value })}
        onBlur={leave}
        disabled={locked}
        placeholder="dana@fund.vc, alex@angel.com"
        className={fieldClass}
      />
      {!sent && invalid.length > 0 && (
        <p className="mt-1.5 text-xs text-bad">Not an email address: {invalid.join(", ")}</p>
      )}
      {offers.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-subtle">
          From your investors
          {offers.map((o) => (
            <Button key={o.email} onClick={() => add(o.email)} disabled={draft.sending} title={o.email} size="sm" className="gap-1.5 text-xs">
              <Plus className="h-3 w-3" /> {o.name}
              <span className="font-normal text-subtle">{o.why}</span>
            </Button>
          ))}
        </div>
      )}
      {deciding.length > 0 && <p className="mt-2 text-xs text-subtle">Not committed: {deciding.join("; ")}.</p>}
      <label htmlFor={id("body")} className={cn(label, "mt-5")}>
        Update
      </label>
      {left.length > 0 && <p id={id("keys")} className="mb-2 text-xs text-muted">Fill in or delete the [brackets]. Tab goes to the next. Esc, then Tab, leaves.</p>}
      <textarea
        id={id("body")}
        ref={box}
        value={body}
        onChange={(e) => type({ body: e.target.value })}
        onKeyDown={onKey}
        onPointerDown={() => (byPointer.current = true)}
        onFocus={onEnter}
        onBlur={() => {
          byPointer.current = false;
          leave();
        }}
        aria-describedby={left.length ? id("keys") : undefined}
        disabled={locked}
        rows={18}
        // The box is as wide as the card, and a line in it is never longer than 720px.
        className={cn(areaClass, "min-h-48 resize-none py-3 pr-[max(12px,calc(100%-732px))] text-base leading-[26px] [field-sizing:content]")}
      />
      {/* Stays in view at the bottom of the window, however long the text is. */}
      <div className="sticky bottom-0 -mx-6 -mb-5 rounded-b-2xl bg-base-2 px-6 pb-5 pt-4">
        <ErrorNote error={deleting instanceof Error ? deleting : null} className="mb-3" />
        <ErrorNote error={problem} action={fix ? { label: fix.label, run: () => navigate(settingsLink(fix.part)) } : draft.sendError || open ? undefined : draft.conflict ? { label: "Keep mine", run: () => void drafts.save(update.id, true) } : { label: "Try now", run: leave }} className="mb-3" />
        {/* Everyone it goes to, however many there are, and the buttons stay in the window. */}
        {confirming && (
          <p className="selectable mb-3 max-h-24 max-w-[720px] overflow-y-auto text-sm text-muted [overflow-wrap:anywhere]">
            Send “{subject.trim()}” {open && "again "}to {list.join(", ")}?
          </p>
        )}
        <div className="flex items-center gap-3">
          {!sent && !confirming && !draft.sending && (
            <span role="status" className="order-last text-xs text-subtle">
              {draft.save === "saving" ? "Saving…" : empty ? empty : left.length ? `${partsLeft(left.length)}.` : !list.length && !invalid.length ? "Choose who gets it." : draft.save === "saved" ? "Saved" : ""}
            </span>
          )}
          {sent ? (
            <span ref={done} tabIndex={-1} className="flex items-center gap-1.5 text-sm font-medium text-good outline-none">
              <CheckCircle2 className="h-4 w-4" /> {demo ? "This is the sample company, so nothing was sent." : `Sent ${update.sent_at ? when(update.sent_at) : ""}`}
            </span>
          ) : draft.sending ? (
            <Button variant="primary" loading>
              Sending
            </Button>
          ) : confirming ? (
            <>
              <Button autoFocus onClick={cancel} onKeyDown={(e) => e.key === "Escape" && cancel()}>Cancel</Button>
              <Button variant="primary" onClick={() => (setConfirming(false), void drafts.send(update.id, demo, Boolean(open)))} onKeyDown={(e) => e.key === "Escape" && cancel()} disabled={!ready}>
                <Send className="h-4 w-4" /> Yes, send
              </Button>
            </>
          ) : open?.how === "not_saved" ? (
            <Button ref={sendButton} variant="primary" onClick={() => void drafts.wentOut(update.id)} loading={draft.writing}>
              Write it down
            </Button>
          ) : (
            <>
              <Button ref={sendButton} variant="primary" onClick={() => setConfirming(true)} disabled={!ready || draft.writing}>
                <Send className="h-4 w-4" /> {open ? "Send again" : "Send update"}
              </Button>
              {open && (
                <Button onClick={() => void drafts.wentOut(update.id)} loading={draft.writing}>
                  It went out
                </Button>
              )}
            </>
          )}
          {!draft.sending && !confirming && (
            <Button variant="ghost" onClick={() => void navigator.clipboard.writeText(`${subject}\n\n${body}`).then(() => setCopied(true))} onBlur={() => setCopied(false)}>
              {copied ? "Copied" : "Copy"}
            </Button>
          )}
          {!locked && !confirming && (
            // Pressed with the mouse, Safari's engine takes the focus away first, which would take the question back.
            <Button variant="ghost" onMouseDown={(e) => e.preventDefault()} loading={deleting === "busy"} onClick={() => (deleting === "asking" ? void remove() : setDeleting("asking"))} onBlur={() => deleting === "asking" && setDeleting(null)}>
              {deleting === "asking" ? "Delete for good?" : "Delete draft"}
            </Button>
          )}
        </div>
      </div>
    </Card>
    </Columns>
  );
}
