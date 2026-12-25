import { ChevronRight, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { sayItIsFixed } from "../../components/inbox/FixedCheck";
import FixButton from "../../components/inbox/FixButton";
import { Bone, Button, ErrorNote } from "../../components/ui";
import { api, isOffline, type BriefItem } from "../../lib/api";
import { ranked } from "../../lib/facts";
import { useKnown } from "../../lib/known";
import { type Decision, type Fact, factsFor, headline, looksLikeBug, people, planDay } from "../../lib/day";
import { useInbox, warmEmail } from "../../lib/inbox";
import { useReconnect } from "../../lib/online";
import { checkMerges, dismissDecision, drop, loadPromises, markShipped, sawTold, usePromises } from "../../lib/promiseStore";
import { firstName, nameOf, promisedRows, waitingLine, type PromisedRow } from "../../lib/promises";
import { useOutgoing } from "../../lib/sending";
import { settingsLink, type SettingsPart } from "../../lib/settings";
import { useAsync } from "../../lib/useAsync";
import { clock, cn } from "../../lib/utils";
import { askFixed } from "../askFixed";
import { useFixesSeen, watchFixes } from "../fixes";
import { useOnBoard } from "../onBoard";

function target(item: BriefItem): { to: string; label: string } | null {
  if (item.kind === "email" && item.ref_id) return { to: `/inbox?id=${encodeURIComponent(item.ref_id)}`, label: "Open" };
  if (item.kind === "connect" && item.ref_id) return { to: settingsLink(item.ref_id as SettingsPart), label: "Link" };
  if (item.kind === "metric" && item.ref_id === "runway") return { to: "/runway", label: "Open" };
  if (item.kind === "system") return { to: `/systems${item.ref_id ? `?incident=${item.ref_id}` : ""}`, label: "Open" };
  return null;
}

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

/** A fact on its own, without the label it has elsewhere. */
function inWords(f: Fact): string {
  if (f.kind === "meeting") return f.over ? `met at ${f.value}` : `meeting at ${f.value}`;
  if (f.kind === "customer") return f.value.endsWith("a month") ? `pays ${f.value}` : f.value;
  if (f.kind === "revenue") return `your MRR is ${f.value.replace(" MRR", "")}`;
  return f.kind === "runway" ? `${f.value} of runway` : f.value;
}

type Line = { title: string; onOpen?: () => void; onHover?: () => void; about: string[]; /** Where it stands, a little brighter than the facts around it. */ stage?: string; more?: string; children?: React.ReactNode };

function RowLine({ title, onOpen, onHover, about, stage, more, children }: Line) {
  const Text = onOpen ? "button" : "div";
  return (
    <li className="group/row flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-xl px-3 py-3.5 transition-colors duration-150 row-hover">
      <Text onClick={onOpen} onMouseEnter={onHover} className="min-w-56 flex-1 rounded-md text-left">
        <span className="block truncate text-base font-medium text-fg">{title}</span>
        {/* One line. What matters most is first, and dots say when there is more. All of it is in the title and in the email. */}
        <span className="tabular mt-0.5 block truncate text-sm leading-5 text-subtle" title={more}>
          {about.map((fact, i) => (
            <span key={fact} className={cn(fact === stage && "text-muted")}>
              {i > 0 && " · "}
              {fact}
            </span>
          ))}
        </span>
      </Text>
      {children && <span className="flex shrink-0 gap-1.5">{children}</span>}
    </li>
  );
}

const inFull = (from: string, facts: Fact[]) => [from, ...facts.map((f) => `${f.value}: ${f.note}`)].filter(Boolean).join("\n");

function Row({ d, first }: { d: Decision; first: boolean }) {
  const navigate = useNavigate();
  const go = target(d.item);
  // The facts other tools hold about this person, in one quiet line.
  const about = (d.email ? [d.from, ...ranked(d.facts).map(inWords)] : [d.detail]).filter(Boolean);
  return (
    <RowLine title={d.title} about={about} more={inFull(d.from, d.facts)} onOpen={go ? () => navigate(go.to) : undefined} onHover={() => d.email && warmEmail(d.email.id)}>
      {d.email && looksLikeBug(d.email) && <FixButton email={d.email} />}
      {go && <Button variant={first ? "primary" : "secondary"} onClick={() => navigate(d.email ? `${go.to}&reply=1` : go.to)}>{d.email ? "Reply" : go.label}</Button>}
    </RowLine>
  );
}

/** A customer who waits to hear about their problem: who, where it stands, and the one next step. */
function PromiseRow({ row, facts, first }: { row: PromisedRow; facts: Fact[]; first: boolean }) {
  const navigate = useNavigate();
  const { promise, email, stage } = row;
  const to = `/inbox?id=${encodeURIComponent(email.id)}`;
  useToldOnce(promise?.told_at ? promise.id : null);
  const button = { variant: first ? "primary" : "secondary" } as const;
  /** Asked beside the email, when more than this fix happened in the repo. */
  async function askThen() {
    const from = promise!.fix_email_id ?? email.id;
    if (await sayItIsFixed(from, promise!)) return;
    askFixed({ emailId: from, then: "stay" });
    navigate(to);
  }
  // A related pull request that was merged before says nothing about this fix, and next to "Shipped?" it would.
  const pr = promise?.pr;
  const said = facts.filter((f) => f.kind !== "code" || (!pr && !/ merged$/.test(f.value)));
  return (
    <RowLine
      title={email.subject || nameOf(email)}
      about={[nameOf(email), stage.words, ...ranked(said).map(inWords)]}
      stage={stage.words}
      more={inFull(`${nameOf(email)}\n${stage.words}${pr ? `: ${pr.title}` : ""}`, said)}
      onOpen={() => navigate(to)}
      onHover={() => warmEmail(email.id)}
    >
      {promise && stage.step && (
        <>
          <button
            onClick={() => void drop(promise, email)}
            aria-label={`Drop ${nameOf(email)}`}
            title="Drop"
            className="rounded-lg p-1.5 text-subtle opacity-0 transition-opacity duration-150 hover:bg-base-4 hover:text-fg focus-visible:opacity-100 group-hover/row:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
          {stage.step === "fix" && <FixButton email={email} />}
          {stage.step === "open" && <Button {...button} onClick={() => navigate(to)}>Open</Button>}
          {stage.step === "reply" && <Button {...button} onClick={() => navigate(`${to}&reply=1`)}>Reply</Button>}
          {stage.step === "fixed" && <Button {...button} onClick={() => void askThen()}>Is it fixed?</Button>}
          {stage.step === "shipped" && <Button {...button} onClick={() => void markShipped(promise)}>Shipped?</Button>}
          {stage.step === "tell" && <Button {...button} onClick={() => (dismissDecision(promise), navigate(`${to}&reply=1`))}>Tell {firstName(email)}</Button>}
        </>
      )}
    </RowLine>
  );
}

const TOLD_SECONDS = 6;
const leaving = new Map<number, number>();

/** That a customer was told is said once. After a few seconds on screen, or when the founder leaves Home, it is gone. */
function useToldOnce(id: number | null) {
  useEffect(() => {
    if (id === null) return;
    window.clearTimeout(leaving.get(id));
    const saw = () => void sawTold(id).catch(() => undefined);
    let left = TOLD_SECONDS;
    const timer = window.setInterval(() => !document.hidden && --left === 0 && saw(), 1000);
    return () => {
      window.clearInterval(timer);
      if (left > 0) leaving.set(id, window.setTimeout(saw, 100)); // not when the row is only drawn again
    };
  }, [id]);
}

/** What needs the founder today. */
export function BriefPanel() {
  const navigate = useNavigate();
  const emails = useInbox();
  // The Meetings card lists them one by one.
  const listed = useOnBoard().has("meetings");
  const brief = useAsync("brief", () => api.brief().then((r) => r.brief));
  const meetings = useAsync("meetings", () => api.meetingsToday());
  // The server ties meetings to mail and pull requests. On the first start the mail arrives after the meetings do.
  const hadMail = useRef(Boolean(emails?.length));
  const { reload: tieMeetings } = meetings;
  useEffect(() => {
    if (hadMail.current || !emails?.length) return;
    hadMail.current = true;
    void tieMeetings();
  }, [emails, tieMeetings]);
  const promises = usePromises();
  const [noPromises, setNoPromises] = useState(false);
  const loadThem = useCallback(() => void loadPromises().then(checkMerges).then(() => setNoPromises(false), () => setNoPromises(true)), []);
  useEffect(() => {
    watchFixes();
    loadThem();
    const timer = window.setInterval(() => document.hidden || loadThem(), 60_000);
    window.addEventListener("focus", loadThem);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", loadThem);
    };
  }, [loadThem]);
  useReconnect(loadThem);
  const promised = promisedRows(promises ?? [], useOutgoing(), useFixesSeen());
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const today = brief.data && isToday(brief.data.created_at) ? brief.data : null;
  const offline = isOffline(brief.error);
  // Who still waits on a fix has to be known before the day can be called quiet.
  const waiting = today ? !promises && !noPromises : brief.loading || refreshing;

  // Left open overnight: ask for the new day's brief when the founder is back, once.
  const asked = useRef(new Date().toDateString());
  const { reload } = brief;
  useEffect(() => {
    const check = () => {
      const day = new Date().toDateString();
      if (document.hidden || asked.current === day) return;
      asked.current = day;
      void reload();
    };
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [reload]);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      brief.setData((await api.refreshBrief()).brief);
    } catch (e) {
      setError(e as Error);
    } finally {
      setRefreshing(false);
    }
  }

  const known = useKnown();
  const day = today && planDay(today, { ...known, emails, promises });
  const open = (day?.decisions.length ?? 0) + promised.filter((r) => r.stage.step && r.stage.step !== "open").length;
  const written = today?.items.filter((i) => i.priority === "high").length ?? 0;
  const mine = new Set(promises?.flatMap((p) => p.email_ids));
  const replies = people(emails?.filter((e) => e.lane === "reply" && !mine.has(e.id)) ?? []).length;
  const left = promised.filter((r) => !r.promise?.told_at);
  const line = left.length ? waitingLine(left.map((r) => ({ email: r.email, shipped_at: r.promise?.shipped_at ?? null }))) : null;
  const top = !day || !today ? null : noPromises && !promises && !open ? today.headline.replace(/\.$/, "") : headline(open, written, today, replies, line);

  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      <div className="flex items-start justify-between gap-3 px-3 pb-3">
        <h3 aria-live="polite" className="text-2xl font-medium tracking-[-0.025em] text-fg">
          {top && (open > 0 || !waiting) ? top : waiting ? "Putting your day together" : offline ? "Back when the server is" : "No brief yet today"}
        </h3>
        {today && (
          <button
            onClick={refresh}
            disabled={refreshing}
            title={`Written at ${clock(today.created_at)}. Write it again`}
            aria-label="Write the brief again"
            className="rounded-lg p-1.5 text-subtle opacity-0 transition-opacity duration-150 hover:bg-base-3 hover:text-fg focus-visible:opacity-100 group-hover/panel:opacity-100"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </button>
        )}
      </div>
      <ErrorNote error={error || (offline ? null : brief.error)} className="mx-3 mb-3" />
      {today?.written_by === "ai_failed" && <p className="px-3 pb-2 text-sm text-subtle">Fixed wording, because the AI didn't answer.</p>}
      {waiting && !today && (
        <div className="appear-late space-y-6 px-3 pt-2" aria-busy="true" aria-label="Loading">
          {[52, 64].map((w) => (
            <div key={w} className="space-y-2.5">
              <Bone style={{ width: `${w}%` }} />
              <Bone className="h-2.5" style={{ width: `${w - 20}%` }} />
            </div>
          ))}
        </div>
      )}
      {!today && !waiting && !offline && (
        <div className="px-3">
          <Button onClick={refresh}>Write today's brief</Button>
        </div>
      )}
      {day && (
        <ul>
          {day.decisions.map((d, i) => (
            <Row key={d.key} d={d} first={i === 0} />
          ))}
          {promised.map((r, i) => (
            <PromiseRow key={r.key} row={r} facts={factsFor(r.email, known)} first={i === 0 && day.decisions.length === 0} />
          ))}
          {[...day.rest.filter((item) => !(listed && item.kind === "meeting")), ...(day.since ? [day.since] : [])].map((item, i) => {
            const go = target(item);
            const Line = go ? "button" : "div";
            return (
              <li key={`rest-${i}`}>
                <Line onClick={go ? () => navigate(go.to) : undefined} title={item.detail} className={cn("flex w-full min-w-0 items-baseline gap-2.5 rounded-xl px-3 py-1.5 text-left text-sm transition-colors duration-150", go && "hover:bg-base-3")}>
                  <span className="w-[34%] max-w-56 shrink-0 truncate text-muted">{item.title}</span>
                  <span className="min-w-0 truncate text-subtle">{item.detail}</span>
                  {go && <ChevronRight aria-hidden className="-ml-1.5 h-3.5 w-3.5 shrink-0 self-center text-subtle" />}
                </Line>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
