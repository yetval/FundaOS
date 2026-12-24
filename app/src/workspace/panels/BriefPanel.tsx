import { ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import FixButton from "../../components/inbox/FixButton";
import { Bone, Button, ErrorNote } from "../../components/ui";
import { api, isOffline, type BriefItem } from "../../lib/api";
import { useApp } from "../../lib/app";
import { headline, looksLikeBug, planDay, type Decision, type Fact } from "../../lib/day";
import { useInbox, warmEmail } from "../../lib/inbox";
import { settingsLink, type SettingsPart } from "../../lib/settings";
import { useAsync } from "../../lib/useAsync";
import { clock, cn } from "../../lib/utils";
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

function Row({ d, first }: { d: Decision; first: boolean }) {
  const navigate = useNavigate();
  const go = target(d.item);
  // The facts other tools hold about this person, in one quiet line.
  const about = (d.email ? [d.from, ...d.facts.map(inWords)] : [d.detail]).filter(Boolean);
  const Text = go ? "button" : "div";
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-xl px-3 py-3.5 transition-colors duration-150 row-hover">
      <Text onClick={go ? () => navigate(go.to) : undefined} onMouseEnter={() => d.email && warmEmail(d.email.id)} className="min-w-56 flex-1 rounded-md text-left">
        <span className="block truncate text-base font-medium text-fg">{d.title}</span>
        {/* One line high: a fact that doesn't fit wraps out of sight whole. All of them are in the title and in the email. */}
        <span className="tabular mt-0.5 flex h-5 flex-wrap gap-x-4 overflow-hidden text-sm leading-5 text-subtle" title={[d.from, ...d.facts.map((f) => `${f.value}: ${f.note}`)].filter(Boolean).join("\n")}>
          {about.map((fact) => (
            <span key={fact} className="max-w-full truncate">
              {fact}
            </span>
          ))}
        </span>
      </Text>
      <span className="flex shrink-0 gap-1.5">
        {d.email && looksLikeBug(d.email) && <FixButton email={d.email} />}
        {go && <Button variant={first ? "primary" : "secondary"} onClick={() => navigate(d.email ? `${go.to}&reply=1` : go.to)}>{d.email ? "Reply" : go.label}</Button>}
      </span>
    </li>
  );
}

/** What needs the founder today. */
export function BriefPanel() {
  const { me } = useApp();
  const navigate = useNavigate();
  const emails = useInbox();
  // The Meetings card lists them one by one.
  const listed = useOnBoard().has("meetings");
  const brief = useAsync("brief", () => api.brief().then((r) => r.brief));
  const meetings = useAsync("meetings", () => api.meetingsToday());
  const metrics = useAsync("metrics", () => api.metrics());
  // The server ties meetings to mail and pull requests. On the first start the mail arrives after the meetings do.
  const hadMail = useRef(Boolean(emails?.length));
  const { reload: tieMeetings } = meetings;
  useEffect(() => {
    if (hadMail.current || !emails?.length) return;
    hadMail.current = true;
    void tieMeetings();
  }, [emails, tieMeetings]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const today = brief.data && isToday(brief.data.created_at) ? brief.data : null;
  const offline = isOffline(brief.error);
  const waiting = !today && (brief.loading || refreshing);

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

  const day = today && planDay(today, { emails, meetings: meetings.data?.events ?? [], metrics: metrics.data ?? null, investors: me?.investor_emails ?? [], now: new Date() });
  const open = day?.decisions.length ?? 0;
  const written = today?.items.filter((i) => i.priority === "high").length ?? 0;
  const replies = emails?.filter((e) => e.lane === "reply").length ?? 0;
  const nothingLinked = today?.checked?.length === 0 && !today.failed?.length;

  return (
    <div className="h-full overflow-y-auto px-3 pb-4">
      <div className="flex items-start justify-between gap-3 px-3 pb-3">
        <h3 aria-live="polite" className="text-2xl font-medium tracking-[-0.025em] text-fg">
          {day && today ? headline(open, written, today, replies) : waiting ? "Putting your day together" : offline ? "Back when the server is" : "No brief yet today"}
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
      {nothingLinked && <p className="max-w-[52ch] px-3 pb-3 text-sm text-muted">Link an account and this becomes your morning list. Your cash and monthly expenses are enough to see your runway.</p>}
      {waiting && (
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
          <p className="mb-4 max-w-[52ch] text-sm text-subtle">It reads your email, revenue, uptime and code, and lists what needs you first.</p>
          <Button onClick={refresh}>Write today's brief</Button>
        </div>
      )}
      {day && (
        <ul>
          {day.decisions.map((d, i) => (
            <Row key={d.key} d={d} first={i === 0} />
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
