import { ChevronRight } from "lucide-react";
import { useChoice } from "../../lib/access";
import type { EmailSummary, Lane } from "../../lib/api";
import { factsFor, people as peopleIn } from "../../lib/day";
import type { Place } from "../../lib/inbox";
import { useKnown } from "../../lib/known";
import { cn } from "../../lib/utils";
import { Bone, Kbd } from "../ui";
import { factValue } from "./Facts";
import { paneBar } from "./tracks";

const SHOWN = 6;

function Hint({ className }: { className?: string }) {
  return useChoice("singleKeys") ? (
    <p className={cn("text-xs text-subtle", className)}>
      Press <Kbd className="mx-0.5">?</Kbd> for shortcuts.
    </p>
  ) : null;
}

/**
 * Beside the list while no email is open: what the list can't show, which is why an email is urgent
 * and what the other tools know about its sender. It opens nothing, so no draft starts by itself.
 * The names stand where the text of an open email starts.
 */
export default function Waiting({ emails, place, onOpen }: { emails: EmailSummary[]; place: Place; onOpen: (id: string) => void }) {
  const known = useKnown();
  const urgent = place === "urgent";
  const people =
    urgent || place === "reply"
      ? emails.map((e) => ({ e, facts: factsFor(e, known), why: urgent ? e.reason : null })).filter(({ facts, why }) => facts.length > 0 || why)
      : [];
  if (people.length === 0) return <div className="px-6"><div className={paneBar}><Hint /></div></div>;
  return (
    <div className="pb-5 pl-6 pr-4">
      <div className={paneBar}>
        <h2 data-card-title="" className="truncate text-sm font-medium text-muted">{urgent ? (people.length === 1 ? "Why this is urgent" : "Why these are urgent") : "What your other tools know"}</h2>
      </div>
      <ul className="-mx-3 max-w-[904px] pt-1">
        {people.slice(0, SHOWN).map(({ e, facts, why }) => (
          <li key={e.id}>
            <button
              onClick={() => onOpen(e.id)}
              data-row="person"
              data-row-press=""
              className="press-fill row-hover grid min-h-[52px] w-full grid-cols-[minmax(0,184px)_minmax(0,1fr)] items-start gap-x-4 rounded-[10px] px-3 py-[7px] text-left text-sm -outline-offset-2 transition-colors"
            >
              <bdi title={e.from_name || e.from_email || undefined} className="truncate font-medium text-fg">{e.from_name || e.from_email}</bdi>
              <span className="min-w-0">
                {why && <span className="block text-muted [overflow-wrap:anywhere]">{why}</span>}
                {facts.length > 0 && (
                  <span className={cn("tabular block text-subtle", why ? "text-xs" : "text-sm")} title={facts.map((f) => `${f.value}: ${f.note}`).join("\n")}>
                    {facts.map((f, i) => (
                      <span key={f.kind} className="inline-block max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {factValue(f)}
                        {/* One value alone, such as a company, says too little. */}
                        {facts.length === 1 && f.note && ` · ${f.note}`}
                        {i < facts.length - 1 && " · "}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Hint className="mt-4" />
    </div>
  );
}

const WAITING: Record<"urgent" | "reply", (n: number) => string> = {
  urgent: (n) => `${n} urgent ${n === 1 ? "email" : "emails"} left`,
  reply: (n) => `${n} ${n === 1 ? "person is" : "people are"} waiting on a reply`,
};

/** Who else waits, in one line that leads there. Nothing when no other lane has anyone. */
export function Elsewhere({ place, emails, onOpen, className }: { place: Place; emails: EmailSummary[]; onOpen: (place: Place) => void; className?: string }) {
  const lane = (of: Lane) => emails.filter((e) => (e.lane ?? "reply") === of);
  const other = (["urgent", "reply"] as const).find((l) => l !== place && lane(l).length > 0);
  if (!other) return null;
  return (
    <button onClick={() => onOpen(other)} className={cn("hit flex w-fit items-center gap-1 text-xs text-subtle transition-colors hover:text-fg", className)}>
      {WAITING[other](other === "reply" ? peopleIn(lane(other)).length : lane(other).length)}
      <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
    </button>
  );
}

/** Beside an empty lane. The list says it is empty, so this only says what is next. `checked` once the mail was really read. */
export function Cleared({ place, emails, checked, onOpen }: { place: Place; emails: EmailSummary[]; checked: boolean; onOpen: (place: Place) => void }) {
  const others = emails.some((e) => e.lane !== place && e.lane !== "fyi");
  if (!others && !checked) return null;
  return (
    <div className="px-6">
      <div className={paneBar}>{others ? <Elsewhere place={place} emails={emails} onOpen={onOpen} className="text-sm" /> : <p className="text-sm text-subtle">No mail is waiting on you.</p>}</div>
    </div>
  );
}

/** The same rows, before the mail is here. */
export function WaitingSkeleton() {
  return (
    <div aria-hidden className="appear-late pl-6 pr-4">
      <div className={paneBar}>
        <Bone className="h-2.5 w-32" />
      </div>
      <div className="pt-1">
        {[52, 40].map((w) => (
          <div key={w} className="grid h-[52px] grid-cols-[minmax(0,184px)_minmax(0,1fr)] gap-x-4 pt-3">
            <Bone className="h-2.5" style={{ width: `${w}%` }} />
            <div className="space-y-2.5">
              <Bone className="h-2.5 w-1/4" />
              <Bone className="h-2.5" style={{ width: `${w + 12}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
