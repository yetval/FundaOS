import { api, type EmailSummary, type Lane } from "../../lib/api";
import { useApp } from "../../lib/app";
import { factsFor } from "../../lib/day";
import type { Place } from "../../lib/inbox";
import { useAsync } from "../../lib/useAsync";
import { Button, Kbd } from "../ui";

const SHOWN = 6;

const hint = (
  <p className="text-sm text-subtle">
    Choose an email to read it. <Kbd className="mx-0.5">?</Kbd> lists the shortcuts.
  </p>
);

/**
 * Beside the list while no email is open: what the list can't show, which is why an email is urgent
 * and what the other tools know about its sender. It opens nothing, so no draft starts by itself.
 */
export default function Waiting({ emails, place, onOpen }: { emails: EmailSummary[]; place: Place; onOpen: (id: string) => void }) {
  const { me } = useApp();
  const meetings = useAsync("meetings", () => api.meetingsToday());
  const metrics = useAsync("metrics", () => api.metrics());
  const known = { meetings: meetings.data?.events ?? [], metrics: metrics.data ?? null, investors: me?.investor_emails ?? [], now: new Date() };
  const urgent = place === "urgent";
  const people =
    urgent || place === "reply"
      ? emails.map((e) => ({ e, facts: factsFor(e, known), why: urgent ? e.reason : null })).filter(({ facts, why }) => facts.length > 0 || why)
      : [];
  if (people.length === 0) return <div className="px-8 py-7">{hint}</div>;
  return (
    <div className="max-w-3xl px-8 py-7">
      <h2 className="text-sm font-medium text-muted">{urgent ? (people.length === 1 ? "Why this is urgent" : "Why these are urgent") : "What your other tools know"}</h2>
      <ul className="-mx-3 mt-2">
        {people.slice(0, SHOWN).map(({ e, facts, why }) => (
          <li key={e.id}>
            <button onClick={() => onOpen(e.id)} className="w-full rounded-xl px-3 py-2.5 text-left -outline-offset-2 transition-colors duration-150 hover:bg-base-3">
              <span className="block text-sm text-fg">
                <bdi className="font-medium">{e.from_name || e.from_email}</bdi>
                {why && <span className="text-muted"> · {why}</span>}
              </span>
              {facts.length > 0 && (
                <span className="mt-0.5 flex flex-wrap gap-x-5 text-sm text-subtle">
                  {facts.map((f) => (
                    <span key={f.kind} className="max-w-72 truncate" title={f.note}>
                      <span className="tabular text-muted">{f.value}</span> {f.note}
                    </span>
                  ))}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-5">{hint}</div>
    </div>
  );
}

const WAITING: Record<"urgent" | "reply", (n: number) => string> = {
  urgent: (n) => `${n} urgent ${n === 1 ? "email" : "emails"} left.`,
  reply: (n) => `${n} ${n === 1 ? "person is" : "people are"} waiting on a reply.`,
};

/** Beside an empty lane. The list says it is empty, so this only says what is next. `checked` once the mail was really read. */
export function Cleared({ place, counts, checked, onOpen }: { place: Place; counts: Record<Lane, number>; checked: boolean; onOpen: (place: Place) => void }) {
  const other = (["urgent", "reply"] as const).find((lane) => lane !== place && counts[lane] > 0);
  if (!other && !checked) return null;
  return (
    <div className="px-8 py-7">
      <p className="text-sm text-muted">{other ? WAITING[other](counts[other]) : "No mail is waiting on you."}</p>
      {other && (
        <Button className="mt-3" onClick={() => onOpen(other)}>
          Show {counts[other] === 1 ? "it" : "them"}
        </Button>
      )}
    </div>
  );
}
