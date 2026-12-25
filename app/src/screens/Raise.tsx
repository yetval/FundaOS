import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Columns, Page } from "../components/page";
import { EntityRow, Pair, Pairs, Skeleton } from "../components/rows";
import { Button, Card, ErrorNote, fieldClass, IconButton, pickFieldClass, RefreshIcon, smallFieldClass, TextButton } from "../components/ui";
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

/** Where a value comes from, so nobody has to trust it blindly. */
function Origin({ of, reset, noMail }: { of: RaiseData["round"] | RaiseData["target"]; reset: () => void; noMail: boolean }) {
  if (of.by === "you" && noMail) return <span>Set by you.</span>;
  if (of.by === "you")
    return (
      <span>
        Set by you.{" "}
        <TextButton onClick={reset}>Use what's in the email</TextButton>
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
function Amount({ id, value, label, onSave }: { id?: string; value: number | null; label: string; onSave: (n: number | null) => void }) {
  const shown = value ? money(value) : "";
  const [text, setText] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  return (
    <input
      id={id}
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
      className={cn(smallFieldClass, "tabular", wrong && "ring-1 ring-[rgb(var(--bad))]")}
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

  const bar = {
    title: "Raise",
    left: <SubTabs of={MONEY} />,
    status: scanning ? "Reading your investor emails…" : !noMail && data?.scanned_at ? `Read from ${me?.server?.demo_mode ? "sample" : "your"} email ${timeAgo(data.scanned_at)}` : null,
    actions: !noMail && (
      <Button size="sm" variant="ghost" onClick={() => void scan()} disabled={scanning || !data}>
        <RefreshIcon busy={scanning} /> Read my email again
      </Button>
    ),
  };

  if (!data) {
    return (
      <Page {...bar}>
        <Columns side={<Card title="The round">{!error && <><Skeleton row="figure" count={1} label="Loading the round" /><Skeleton row="pair" /></>}</Card>}>
          <Card title="Who is likely to invest">{error ? <ErrorNote error={isOffline(error) ? "Your raise shows up here when the server is back." : error} action={{ label: "Try again", run: () => void reload() }} /> : <Skeleton row="entity" count={4} label="Loading your investors" />}</Card>
        </Columns>
      </Page>
    );
  }

  const open = openInvestors(data);
  const passed = data.investors.filter((i) => i.stage === "passed");
  const now = metrics.data ? startingPoint(metrics.data) : null;
  const rows = (list: Investor[]) =>
    list.map((i) => <InvestorRow key={i.email} investor={i} onRemove={() => void remove(i)} onChange={(patch) => void save({ investor: { email: i.email, ...patch } })} />);
  const source = (of: RaiseData["round"] | RaiseData["target"], reset: () => void) => <Origin noMail={noMail} of={of} reset={reset} />;
  // The round and the target are mostly from one email, which is said once.
  const same = data.round.by !== "you" && data.target.by !== "you" && data.round.from?.who === data.target.from?.who && data.round.from?.at === data.target.from?.at;

  return (
    <Page {...bar}>
      <Columns
        side={
          <Card title="The round">
            <div className="tabular text-2xl font-medium tracking-[-0.03em] text-fg">{money(data.committed)}</div>
            <div className="mt-0.5 text-xs text-subtle">
              committed{data.target.value ? ` of ${money(data.target.value)}` : ""}
              {withoutAmount(data)}
            </div>
            {data.target.value !== null && data.target.value > 0 && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-base-3">
                <div className="h-full rounded-full bg-fg" style={{ width: `${Math.min(100, (data.committed / data.target.value) * 100)}%` }} />
              </div>
            )}
            <div className="mt-5 grid gap-2">
              <Pair label="Round" htmlFor="raise-round">
                <span className="w-40">
                  <select id="raise-round" value={data.round.value ?? ""} onChange={(e) => void save({ raise: { round: (e.target.value || "none") as Round } })} className={pickFieldClass}>
                    <option value="">Not raising yet</option>
                    {ROUNDS.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </span>
              </Pair>
              {!same && <p className="-mt-1 text-xs text-subtle empty:hidden">{source(data.round, () => void save({ raise: { round: null } }))}</p>}
              <Pair label="Target" htmlFor="raise-target">
                <span className="w-40">
                  <Amount id="raise-target" value={data.target.value} label="Target" onSave={(target) => void save({ raise: { target } })} />
                </span>
              </Pair>
            </div>
            <p className="mt-2 text-xs text-subtle empty:hidden">{source(data.target, () => void save({ raise: { target: null } }))}</p>
          </Card>
        }
        extra={now && (saved.data || saved.error) ? <Lasts now={now} plan={saved.data} raise={data} today={today} /> : <></>}
      >
        <Card
          title="Who is likely to invest"
          note={open.length > 0 && "By stage and last email. Not a forecast."}
          action={
            <Button size="sm" variant="ghost" onClick={() => setAdding(!adding)} aria-expanded={adding} aria-label="Add an investor">
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          }
        >
          <ErrorNote error={unsaved?.text ?? problem} action={unsaved?.waits ? { label: "Try now", run: () => void raiseEdits.flush() } : undefined} className="mb-3" />
          {adding && <AddInvestor onAdd={(patch) => save({ investor: patch })} already={(email) => onList(data, email)} onClose={() => setAdding(false)} />}
          {noMail && (
            <div className="mb-3">
              <p className="mb-3 text-sm text-muted">FundaOS finds your investors and the round in your email.</p>
              <Button variant="primary" onClick={() => navigate(settingsLink("gmail"))}>
                Link Gmail
              </Button>
            </div>
          )}
          {data.investors.length === 0 && !noMail && <p className="text-sm text-subtle">{scanning ? "Looking through your email…" : "No investors yet."}</p>}
          {data.investors.length > 0 && (
            <ul>
              {rows(open)}
              {rows(passed)}
            </ul>
          )}
        </Card>
      </Columns>
      <UndoToast label={last ? `${last.who} removed` : null} onUndo={() => void putBack()} />
    </Page>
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
  return (
    <Card title="Cash lasts">
      <Pairs>
        <Pair label={arriving ? "Without the round" : without.months !== null ? `Until ${day(dateAfter(without.months, today))}` : "With the cash you have"}>{forecastText(without)}</Pair>
        {after && <Pair label={`${planned && raiseTooLate(now, { ...rest, raise: planned }, today) ? "Before" : "With"} ${money(arriving!.amount)} ${when}`}>{forecastText(after)}</Pair>}
      </Pairs>
      <p className="mt-1.5 text-xs text-subtle">
        {counted ? `Counts your plan: ${counted}. ` : plan ? "At today's spending. " : "Without your plan, which didn't load. "}
        <TextButton onClick={() => navigate("/runway")}>Open Runway</TextButton>
      </p>
      {!underway(raise) && !planned && without.months !== null && (
        <p className="mt-3 text-sm text-muted">
          {without.months <= MONTHS_TO_RAISE
            ? "A round often takes six months. Start now, or cut costs first."
            : `A round often takes six months, so start by ${day(dateAfter(without.months - MONTHS_TO_RAISE, today))}.`}
        </p>
      )}
    </Card>
  );
}

type Patch = Omit<Parameters<typeof api.changeInvestor>[0], "email">;

function InvestorRow({ investor: i, onChange, onRemove }: { investor: Investor; onChange: (patch: Patch) => void; onRemove: () => void }) {
  const navigate = useNavigate();
  const who = i.name || i.email;
  const passed = i.stage === "passed";
  const said = i.next_step ? `Next: ${i.next_step}` : i.last ? (i.last.subject ?? "No subject") : null;
  return (
    <EntityRow
      name={<span title={i.email}>{who}</span>}
      sub={i.firm || (i.name ? i.email : undefined)}
      quiet={passed}
      about={
        i.last ? (
          <button onClick={() => navigate(`/inbox?id=${encodeURIComponent(i.last!.id)}`)} title={i.next_step ?? i.last.subject ?? "Open the email"} className="max-w-full truncate text-left transition-opacity hover:text-fg hover:underline hover:underline-offset-4 active:opacity-60">
            {said}
          </button>
        ) : (
          said
        )
      }
      aboutSub={i.last?.at ? timeAgo(i.last.at) : "No email yet"}
      shy={
        <IconButton label={`${who} is not an investor`} title="Not an investor" onClick={onRemove}>
          <X className="h-3.5 w-3.5" />
        </IconButton>
      }
      value={i.stage === "committed" ? <Amount value={i.amount ?? null} label={`Amount from ${who}`} onSave={(amount) => onChange({ amount: amount ?? 0 })} /> : passed ? null : <span className="pl-2.5">{i.likelihood}</span>}
      control={
        <select value={i.stage} onChange={(e) => onChange({ stage: e.target.value as Stage })} aria-label={`Stage of ${who}`} className={pickFieldClass}>
          {STAGES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      }
    />
  );
}

function AddInvestor({ onAdd, already, onClose }: { already: (email: string) => Investor | null; onAdd: (patch: { email: string; name: string; firm?: string; hidden: false }) => Promise<boolean>; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [firm, setFirm] = useState("");
  const [wrong, setWrong] = useState("");
  return (
    <form
      className="mb-3 flex flex-wrap items-center gap-2"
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
      <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" maxLength={200} className={cn(fieldClass, "w-40")} />
      <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" maxLength={320} className={cn(fieldClass, "w-52")} />
      <input value={firm} onChange={(e) => setFirm(e.target.value)} placeholder="Fund" aria-label="Fund" maxLength={200} className={cn(fieldClass, "w-36")} />
      <Button type="submit">Add</Button>
      {wrong && (
        <p role="alert" className="basis-full text-xs text-bad">
          {wrong}
        </p>
      )}
    </form>
  );
}
