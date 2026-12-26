import { useEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, type InvestorUpdate } from "../lib/api";
import { count, monthName, shortDay, when } from "../lib/format";
import { useToday } from "../lib/fresh";
import { plainError, relinkPart } from "../lib/relink";
import { settingsLink, type SettingsPart } from "../lib/settings";
import { textOf, unsettled } from "../lib/updateDrafts";
import { drafts, useUpdateDraft } from "../lib/updateSaver";
import { blank, numbersUsed, partsLeft, standing, unfilled } from "../lib/updates";
import { useAsync } from "../lib/useAsync";
import { money, parseEmails } from "../lib/utils";
import { Pair, Pairs, Skeleton } from "./rows";
import { Button, Card, ErrorNote, TextButton, Working } from "./ui";

const FRESH_MS = 5 * 60_000;

/** Two halves under each other in the third column of a wide window, and beside each other everywhere else. */
const Halves = ({ children, numbers }: { children: ReactNode; numbers?: ReactNode }) => (
  <div className="grid grid-cols-2 items-start gap-10 min-[1640px]:grid-cols-1 min-[1640px]:gap-5">
    <div className="min-w-0">{children}</div>
    {numbers && <div className="-mt-1 min-w-0 min-[1640px]:mt-0">{numbers}</div>}
  </div>
);

const people = (n: number) => `${count(n)} ${n === 1 ? "investor" : "investors"}`;

/**
 * This month's update to investors: what it starts with, how far the draft is, or when it went out. It is written and sent
 * on a page of its own. `lead` is off while something else on the screen comes first. `wanted` is a link that meant this
 * card, so the keyboard starts here.
 */
export default function UpdateCard({ demo, lead, wanted }: { demo: boolean; lead: boolean; wanted: boolean }) {
  const navigate = useNavigate();
  useToday(); // the month in the title
  const now = new Date();
  const { data, error, reload } = useAsync("updates", () => api.updates());
  const box = useRef<HTMLDivElement>(null);
  const there = data !== null;
  useEffect(() => {
    if (!wanted || !there) return;
    // A screen first goes to where it was left, and this comes after that.
    const timer = window.setTimeout(() => {
      box.current?.scrollIntoView({ block: "nearest" });
      box.current?.querySelector<HTMLElement>("[data-lead]")?.focus({ preventScroll: true });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [wanted, there]);

  const { draft, sent, last } = standing(data?.updates ?? [], now);
  const month = monthName(now);
  const variant = lead ? "primary" : "secondary";
  const before = last && !sent ? `Last sent ${shortDay(last.sent_at!, now)}` : undefined;
  const open = (u: InvestorUpdate) => navigate(`/updates?id=${u.id}`);
  if (draft) return <div ref={box}><Draft update={draft} {...{ variant, before, now }} onOpen={() => open(draft)} /></div>;
  return (
    <div ref={box}>
      <Card title={`${month} update`} fact={data && !sent ? (before ?? "None sent yet") : undefined}>
        {!data ? (
          error ? <ErrorNote error={plainError(error.message)} action={{ label: "Try again", run: () => void reload() }} /> : <Skeleton row="line" count={3} label="Loading your update" />
        ) : sent ? (
          <Halves numbers={<Used body={sent.body} update={sent} />}>
            <Said subject={sent.subject}>
              {demo ? "This is the sample company, so nothing was sent." : `Sent ${when(sent.sent_at!, now)} to ${people(sent.recipients.length)}.`}
            </Said>
            <Button data-lead="" onClick={() => open(sent)}>
              Read it
            </Button>
          </Halves>
        ) : (
          <Nothing variant={variant} />
        )}
      </Card>
    </div>
  );
}

const Said = ({ subject, children }: { subject: string; children: ReactNode }) => (
  <div className="mb-4 text-sm">
    <p title={subject} className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]">
      {subject.trim() || "No subject yet"}
    </p>
    <p className="mt-0.5 text-xs text-subtle empty:hidden">{children}</p>
  </div>
);

/** A draft, with what was typed a moment ago and isn't on the server yet. */
function Draft({ update, variant, before, now, onOpen }: { update: InvestorUpdate; variant: "primary" | "secondary"; before?: string; now: Date; onOpen: () => void }) {
  const navigate = useNavigate();
  const state = useUpdateDraft(update.id);
  const { subject, body, to } = textOf(update, state);
  // What goes wrong with it is said here, so it isn't said in a corner of the window too.
  useEffect(() => drafts.watch(update.id), [update.id]);
  const left = unfilled(body).length;
  const { valid, invalid } = parseEmails(to);
  const missing = blank(subject, body) ?? (left ? `${partsLeft(left)}.` : invalid.length ? `Not an email address: ${invalid.join(", ")}.` : valid.length ? null : "Choose who gets it.");
  const open = unsettled(update, state);
  const problem = state.sendError?.message ?? open?.text ?? (state.conflict ? "It was changed in another window too. Open it to choose which text stays." : state.save === "waiting" ? "Not saved yet. It saves when the server answers." : state.save === "refused" ? `Not saved. ${state.error?.message}` : null);
  // Last month's draft stands in the way of this month's update.
  const current = update.period === `${monthName(now)} ${now.getFullYear()}`;
  return (
    <Card title={`${update.period.replace(` ${now.getFullYear()}`, "")} update`} fact={before ?? (open ? undefined : "None sent yet")}>
      <Halves numbers={<Used body={body} update={update} />}>
        <Said subject={subject}>{state.sending || open ? null : missing ?? `Ready to send to ${people(valid.length)}.`}</Said>
        {problem && !state.sending && (
          <p role="alert" className="-mt-2 mb-4 text-xs text-bad">
            {problem}
          </p>
        )}
        {state.sending ? (
          <Working className="min-h-8 text-sm text-muted">Sending to {people(valid.length)}…</Working>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button data-lead="" variant={variant} onClick={onOpen}>
              {state.sendError || open ? "Open it" : missing ? "Finish it" : "Review and send"}
            </Button>
            {!current && (
              <Button variant="ghost" onClick={() => navigate("/updates?new=1")}>
                Draft {monthName(now)}'s
              </Button>
            )}
          </div>
        )}
      </Halves>
    </Card>
  );
}

/** The numbers a text has in it. */
function Used({ body, update }: { body: string; update: InvestorUpdate }) {
  const used = numbersUsed(body, update.metrics ?? {});
  if (!used.length) return null;
  return (
    <Pairs>
      {used.map(([name, value]) => (
        <Pair key={name} label={name}>
          {value}
        </Pair>
      ))}
    </Pairs>
  );
}

/** No draft yet: what a new one is written from, as it is now. A source that isn't linked, or didn't answer, says so and offers the way out. */
function Nothing({ variant }: { variant: "primary" | "secondary" }) {
  const navigate = useNavigate();
  const metrics = useAsync("metrics", () => api.metrics());
  const activity = useAsync("github-30", () => api.githubActivity(30), FRESH_MS);
  const m = metrics.data;
  const offer = (label: string, does: string, run: () => void) => (
    <Pair label={label}>
      <TextButton onClick={run} className="font-normal">
        {does}
      </TextButton>
    </Pair>
  );
  const failed = (name: string, part: SettingsPart, message: string, again: () => void) =>
    relinkPart(plainError(message)) ? offer(`${name} needs you`, "Link again", () => navigate(settingsLink(part))) : offer(`${name} didn't answer`, "Try again", again);
  const noCode = (activity.error as { code?: string } | null)?.code === "not_connected";
  const merged = activity.data?.repos.reduce((n, r) => n + r.merged_pull_requests.length, 0);
  const numbers = (
    <Pairs>
      {!m ? (
        metrics.error ? offer("Your numbers didn't load", "Try again", () => void metrics.reload()) : <Skeleton row="pair" count={3} label="Loading your numbers" />
      ) : !m.connected ? (
        offer("Revenue and customers", "Link Stripe", () => navigate(settingsLink("stripe")))
      ) : m.error ? (
        failed("Stripe", "stripe", m.error, () => void metrics.reload())
      ) : (
        <>
          {m.mrr != null && <Pair label="MRR">{money(m.mrr, m.currency)}</Pair>}
          {m.new_customers_30d != null && <Pair label="New customers, 30 days">{count(m.new_customers_30d)}</Pair>}
          {m.churned_30d != null && <Pair label="Churn, 30 days">{count(m.churned_30d)}</Pair>}
        </>
      )}
      {merged !== undefined ? (
        <Pair label="Merged, 30 days">{merged ? `${count(merged)} pull ${merged === 1 ? "request" : "requests"}` : "Nothing"}</Pair>
      ) : !activity.error ? (
        <Skeleton row="pair" count={1} label="Loading what shipped" />
      ) : noCode ? (
        offer("What shipped", "Link GitHub", () => navigate(settingsLink("github")))
      ) : (
        failed("GitHub", "github", activity.error.message, () => void activity.reload())
      )}
    </Pairs>
  );
  return (
    <Halves numbers={numbers}>
      <p className="mb-4 text-sm text-fg">
        {m && !m.connected && noCode ? "Starts as an outline. With Stripe and GitHub linked, your numbers and what shipped are in it." : "Starts with these numbers and what shipped. You add the wins, lowlights and asks."}
      </p>
      <Button data-lead="" variant={variant} onClick={() => navigate("/updates?new=1")}>
        Draft the update
      </Button>
    </Halves>
  );
}
