import { Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bone, Button, Card, CardTitle, ErrorNote, PageHeader } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { useReconnect } from "../lib/online";
import { api, isOffline, type Investor, type Raise as RaiseData, type Round, type Stage } from "../lib/api";
import { useApp } from "../lib/app";
import { onList, withEdits, type Edit } from "../lib/raiseEdits";
import { raiseEdits, useRaiseEdits } from "../lib/raiseSaver";
import { useKeys } from "../lib/keys";
import { dateAfter, EMPTY_PLAN, forecast, forecastText, monthKey, monthsAhead, planText, raiseAhead, raiseTooLate, roundTarget, startingPoint, underway, type Now, type Plan } from "../lib/runway";
import { loadPlan } from "../lib/runwayPlan";
import { settingsLink } from "../lib/settings";
import { useAsync } from "../lib/useAsync";
import { cn, money, parseAmount, parseEmails, timeAgo } from "../lib/utils";
import { openInvestors, useRaise } from "../workspace/panels/RolePanels";
import { LONG_UNDO_MS } from "../workspace/undo";
import SubTabs from "../components/SubTabs";
import { MONEY } from "../lib/nav";

const ROUNDS: Round[] = ["Pre-seed", "Seed", "Series A", "Series B", "Series C", "Bridge"];
const STAGES: { id: Stage; name: string }[] = [
  { id: "contacted", name: "In touch" },
  { id: "meeting", name: "Meeting" },
  { id: "diligence", name: "Due diligence" },
  { id: "term_sheet", name: "Term sheet" },
  { id: "committed", name: "Committed" },
  { id: "passed", name: "Passed" },
];
// A round rarely closes in less than half a year, so that much cash should be left when it starts.
const MONTHS_TO_RAISE = 6;

const field = "h-8 rounded-md border border-edge bg-transparent px-2 text-sm text-fg outline-none placeholder:text-subtle focus:ring-1 focus:ring-[rgb(var(--ring))]";

/** Where a value comes from, so nobody has to trust it blindly. */
function Origin({ of, reset, noMail }: { of: RaiseData["round"] | RaiseData["target"]; reset: () => void; noMail: boolean }) {
  if (of.by === "you" && noMail) return <span>Set by you.</span>;
  if (of.by === "you")
    return (
      <span>
        Set by you.{" "}
        <button onClick={reset} className="hit underline underline-offset-2 hover:text-fg">
          Use what's in the email
        </button>
      </span>
    );
  if (of.from) return <span>From {of.from.who}'s email{of.from.at ? `, ${timeAgo(of.from.at)}` : ""}</span>;
  return <span>{of.value !== null ? "From your email" : noMail ? "" : "Not found in your email"}</span>;
}

/** Somebody who said yes without an amount isn't in the sum. */
const withoutAmount = (r: RaiseData) => {
  const n = r.investors.filter((i) => i.stage === "committed" && !i.amount).length;
  return n ? `, and ${n} without an amount` : "";
};

/** An amount that saves when the field is left, not on every key. */
function Amount({ value, label, onSave, className }: { value: number | null; label: string; onSave: (n: number | null) => void; className?: string }) {
  const shown = value ? money(value) : "";
  const [text, setText] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  return (
    <input
      value={text ?? shown}
      aria-label={label}
      aria-invalid={wrong}
      placeholder="$0"
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setText(e.target.value);
        setWrong(false);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={() => {
        if (text === null) return;
        try {
          const next = parseAmount(text, label);
          setText(null);
          if (next !== value) onSave(next);
        } catch {
          setWrong(true);
        }
      }}
      className={cn(field, "tabular", wrong && "ring-1 ring-[rgb(var(--bad))]", className)}
    />
  );
}

export default function Raise() {
  const navigate = useNavigate();
  const { me, chatOpen, commandOpen } = useApp();
  const { data: found, error, reload, scan, scanning, problem, noMail } = useRaise();
  const { waiting, problem: unsaved } = useRaiseEdits();
  const data = useMemo(() => found && withEdits(found, waiting), [found, waiting]);
  const metrics = useAsync("metrics", () => api.metrics());
  const saved = useAsync("runway-plan", loadPlan);
  useReconnect(() => void raiseEdits.flush());
  useEffect(() => void raiseEdits.flush(), []); // what an earlier visit couldn't save
  const [adding, setAdding] = useState(false);
  const today = useMemo(() => new Date(), []);

  const save = (edit: Edit) => raiseEdits.edit(edit);

  // Taken off the list, newest last. Each can come back for a while, with its stage and amount as they were.
  const [removed, setRemoved] = useState<{ email: string; who: string }[]>([]);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const last = removed[removed.length - 1];

  async function remove(i: Investor) {
    if (!(await save({ investor: { email: i.email, hidden: true } }))) return;
    const gone = { email: i.email, who: i.name || i.email };
    setRemoved((all) => [...all, gone]);
    timers.current.push(window.setTimeout(() => setRemoved((all) => all.filter((r) => r !== gone)), LONG_UNDO_MS));
  }

  async function putBack() {
    if (last && (await save({ investor: { email: last.email, hidden: false } }))) setRemoved((all) => all.filter((r) => r !== last));
  }
  useKeys({ z: () => void putBack() }, !chatOpen && !commandOpen);

  if (!data) {
    return (
      <div>
        <PageHeader title="Money" beside={<SubTabs of={MONEY} />} />
        <div className="mx-8 max-w-xl">
          {error ? <ErrorNote error={isOffline(error) ? "Your raise shows up here when the server is back." : error} action={{ label: "Try again", run: () => void reload() }} /> : <Card className="appear-late space-y-4 p-6"><Bone className="w-32" /><Bone className="w-2/3" /><Bone className="w-1/2" /></Card>}
        </div>
      </div>
    );
  }

  const open = openInvestors(data);
  const passed = data.investors.filter((i) => i.stage === "passed");
  const now = metrics.data ? startingPoint(metrics.data) : null;

  return (
    <div className="pb-16">
      <PageHeader
        title="Money"
        beside={<SubTabs of={MONEY} />}
        subtitle={scanning ? "Reading your investor emails…" : noMail ? undefined : data.scanned_at ? `Read from ${me?.server?.demo_mode ? "sample" : "your"} email ${timeAgo(data.scanned_at)}` : undefined}
        actions={
          !noMail && (
            <Button onClick={() => void scan()} loading={scanning}>
              {!scanning && <RefreshCw className="h-3.5 w-3.5" />} Read my email again
            </Button>
          )
        }
      />
      <div className="mx-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-4">
          {noMail && (
            <Card className="p-6">
              <p className="mb-3 max-w-lg text-sm leading-relaxed text-muted">FundaOS finds your investors and the round in your email.</p>
              <Button variant="primary" onClick={() => navigate(settingsLink("gmail"))}>
                Link Gmail
              </Button>
            </Card>
          )}
          <ErrorNote error={unsaved?.text ?? problem} action={unsaved?.waits ? { label: "Try now", run: () => void raiseEdits.flush() } : undefined} />
          <Card className="py-6">
            <div className="flex items-center justify-between pl-6 pr-3">
              <CardTitle>Who is likely to invest</CardTitle>
              <Button variant="ghost" onClick={() => setAdding(!adding)} aria-expanded={adding}>
                <Plus className="h-3.5 w-3.5" /> Add an investor
              </Button>
            </div>
            {adding && <AddInvestor onAdd={(patch) => save({ investor: patch })} already={(email) => onList(data, email)} onClose={() => setAdding(false)} />}
            {open.length === 0 && <p className="px-6 pt-3 text-sm text-subtle">{scanning ? "Looking through your email…" : "No investors yet."}</p>}
            <ul className="mt-2 px-3">
              {open.map((i) => (
                <InvestorRow key={i.email} investor={i} onRemove={() => void remove(i)} onChange={(patch) => void save({ investor: { email: i.email, ...patch } })} />
              ))}
            </ul>
            {open.length > 0 && <p className="px-6 pt-3 text-xs text-subtle">Ranked by stage and how recently they wrote. Not a forecast.</p>}
          </Card>
          {passed.length > 0 && (
            <Card className="py-6">
              <div className="px-6">
                <CardTitle>Passed this time</CardTitle>
              </div>
              <ul className="mt-2 px-3">
                {passed.map((i) => (
                  <InvestorRow key={i.email} investor={i} onRemove={() => void remove(i)} onChange={(patch) => void save({ investor: { email: i.email, ...patch } })} />
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card className="p-6">
          <CardTitle>The round</CardTitle>
          <label className="mt-4 block text-xs text-subtle">
            Round
            <select value={data.round.value ?? ""} onChange={(e) => void save({ raise: { round: (e.target.value || "none") as Round } })} className={cn(field, "mt-1 block w-full")}>
              <option value="">Not raising yet</option>
              {ROUNDS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-xs text-subtle">
            <Origin noMail={noMail} of={data.round} reset={() => void save({ raise: { round: null } })} />
          </p>
          <div className="mt-4 text-xs text-subtle">
            Target
            <Amount value={data.target.value} label="Target" onSave={(target) => void save({ raise: { target } })} className="mt-1 block w-full" />
          </div>
          <p className="mt-1 text-xs text-subtle">
            <Origin noMail={noMail} of={data.target} reset={() => void save({ raise: { target: null } })} />
          </p>

          <div className="mt-7">
            <div className="tabular text-2xl font-medium tracking-[-0.03em] text-fg">{money(data.committed)}</div>
            <div className="text-xs text-subtle">committed{data.target.value ? ` of ${money(data.target.value)}` : ""}{withoutAmount(data)}</div>
            {data.target.value !== null && data.target.value > 0 && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-base-3">
                <div className="h-full rounded-full bg-fg" style={{ width: `${Math.min(100, (data.committed / data.target.value) * 100)}%` }} />
              </div>
            )}
          </div>

          {now && (saved.data || saved.error) && <Lasts now={now} plan={saved.data} raise={data} today={today} />}
        </Card>
      </div>
      <UndoToast label={last ? `${last.who} removed` : null} onUndo={() => void putBack()} />
    </div>
  );
}

/** How long the cash lasts without the round and with it, from the same plan as the Runway tab. */
function Lasts({ now, plan, raise, today }: { now: Now; plan: Plan | null; raise: RaiseData; today: Date }) {
  const navigate = useNavigate();
  const rest = { ...(plan ?? EMPTY_PLAN), raise: null };
  const without = forecast(now, rest, today);
  // The amount and month in the plan, when it has them. If not, the target, as if it came today.
  const planned = plan && raiseAhead(plan, today);
  const target = roundTarget(raise);
  const arriving = planned ?? (target ? { amount: target, month: monthKey(today) } : null);
  const after = arriving && forecast(now, { ...rest, raise: arriving }, today);
  const [year, month] = (planned?.month ?? monthKey(today)).split("-").map(Number);
  const when = planned && monthsAhead(planned.month, today) > 0 ? `in ${new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" })}` : "now";
  const counted = planText(rest, now, today);
  const day = (at: Date) => at.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const line = (label: string, months: string) => (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular font-medium text-fg">{months}</dd>
    </div>
  );
  return (
    <div className="mt-7 text-sm leading-relaxed">
      <h3 className="mb-1 text-xs text-subtle">Cash lasts</h3>
      <dl className="space-y-1">
        {line(arriving ? "Without the round" : without.months !== null ? `Until ${day(dateAfter(without.months, today))}` : "With the cash you have", forecastText(without))}
        {after && line(`${planned && raiseTooLate(now, { ...rest, raise: planned }, today) ? "Before" : "With"} ${money(arriving!.amount)} ${when}`, forecastText(after))}
      </dl>
      <p className="mt-2 text-xs text-subtle">
        {counted ? `Counts your plan: ${counted}. ` : plan ? "At today's spending. " : "Without your plan, which didn't load. "}
        <button onClick={() => navigate("/runway")} className="hit text-muted underline underline-offset-4 hover:text-fg">
          Open Runway
        </button>
      </p>
      {!underway(raise) && !planned && without.months !== null && (
        <p className="mt-3 text-muted">
          {without.months <= MONTHS_TO_RAISE
            ? "A round often takes six months. Start now, or cut costs first."
            : `A round often takes six months, so start by ${day(dateAfter(without.months - MONTHS_TO_RAISE, today))}.`}
        </p>
      )}
    </div>
  );
}

type Patch = Omit<Parameters<typeof api.changeInvestor>[0], "email">;

function InvestorRow({ investor: i, onChange, onRemove }: { investor: Investor; onChange: (patch: Patch) => void; onRemove: () => void }) {
  const navigate = useNavigate();
  const who = i.name || i.email;
  return (
    <li className="group/row flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-3 py-2.5 transition-colors duration-150 row-hover">
      <div className="min-w-48 flex-1">
        <div className="truncate text-sm font-medium text-fg" title={i.email}>
          {who}
          {i.firm && <span className="font-normal text-subtle"> · {i.firm}</span>}
        </div>
        <div className="flex gap-1 text-xs text-subtle" title={i.next_step ?? i.last?.subject ?? undefined}>
          {i.last ? (
            <button onClick={() => navigate(`/inbox?id=${encodeURIComponent(i.last!.id)}`)} title="Open the email" className="-my-[3px] min-w-0 truncate py-[3px] text-left hover:text-fg hover:underline hover:underline-offset-4">
              {i.next_step ? `Next: ${i.next_step}` : (i.last.subject ?? "No subject")}
            </button>
          ) : (
            <span className="min-w-0 truncate">{i.next_step ? `Next: ${i.next_step}` : i.email}</span>
          )}
          {i.last?.at && <span className="shrink-0">· {timeAgo(i.last.at)}</span>}
        </div>
      </div>
      <button
        onClick={onRemove}
        title="Not an investor"
        aria-label={`${who} is not an investor`}
        className="rounded-md p-1.5 text-subtle opacity-0 hover:bg-base-4 hover:text-fg focus-visible:opacity-100 group-hover/row:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      {i.stage === "committed" ? (
        <Amount value={i.amount ?? null} label={`Amount from ${who}`} onSave={(amount) => onChange({ amount: amount ?? 0 })} className="w-28 text-right" />
      ) : (
        <span className="w-28 px-2 text-right text-xs text-muted">{i.stage === "passed" ? "" : i.likelihood}</span>
      )}
      <select value={i.stage} onChange={(e) => onChange({ stage: e.target.value as Stage })} aria-label={`Stage of ${who}`} className={cn(field, "w-36")}>
        {STAGES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </li>
  );
}

function AddInvestor({ onAdd, already, onClose }: { already: (email: string) => Investor | null; onAdd: (patch: { email: string; name: string; firm?: string; hidden: false }) => Promise<boolean>; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [firm, setFirm] = useState("");
  const [wrong, setWrong] = useState("");
  return (
    <form
      className="mx-5 mt-3 flex flex-wrap items-center gap-2"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={async (e) => {
        e.preventDefault();
        const there = already(email);
        if (there) return setWrong(`${there.name || there.email} is on your list already${there.stage === "passed" ? ", under Passed" : ""}. Change them there.`);
        if (!parseEmails(email).valid.length) return setWrong("That isn't an email address.");
        setWrong("");
        if (await onAdd({ email: email.trim(), name: name.trim(), ...(firm.trim() && { firm: firm.trim() }), hidden: false })) onClose();
      }}
    >
      <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" maxLength={200} className={cn(field, "w-40")} />
      <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" maxLength={320} className={cn(field, "w-52")} />
      <input value={firm} onChange={(e) => setFirm(e.target.value)} placeholder="Fund" aria-label="Fund" maxLength={200} className={cn(field, "w-36")} />
      <Button type="submit">Add</Button>
      {wrong && (
        <p role="alert" className="basis-full text-xs text-bad">
          {wrong}
        </p>
      )}
    </form>
  );
}
