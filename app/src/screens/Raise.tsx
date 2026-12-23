import { Plus, RefreshCw, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bone, Button, Card, CardTitle, ErrorNote, PageHeader } from "../components/ui";
import { api, isOffline, type Investor, type Raise as RaiseData, type Round, type Stage } from "../lib/api";
import { dateAfter, EMPTY_PLAN, forecast, forecastText, monthKey, startingPoint } from "../lib/runway";
import { settingsLink } from "../lib/settings";
import { useAsync } from "../lib/useAsync";
import { cn, money, parseAmount, timeAgo } from "../lib/utils";
import { openInvestors, useRaise } from "../workspace/panels/RolePanels";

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

const field = "h-8 rounded-md bg-base-3 px-2 text-sm text-fg outline-none placeholder:text-subtle focus:ring-1 focus:ring-[rgb(var(--ring))]";

/** Where a value comes from, so nobody has to trust it blindly. */
function Origin({ of, reset }: { of: RaiseData["round"] | RaiseData["target"]; reset: () => void }) {
  if (of.by === "you")
    return (
      <span>
        Set by you.{" "}
        <button onClick={reset} className="underline underline-offset-2 hover:text-fg">
          Use what's in the email
        </button>
      </span>
    );
  if (of.from) return <span>From {of.from.who}'s email{of.from.at ? `, ${timeAgo(of.from.at)}` : ""}</span>;
  return <span>{of.value === null ? "Not found in your email" : "From your email"}</span>;
}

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
  const { data, setData, error, scan, scanning, problem, noMail } = useRaise();
  const metrics = useAsync("metrics", () => api.metrics());
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [adding, setAdding] = useState(false);
  const today = useMemo(() => new Date(), []);

  async function save(work: () => Promise<RaiseData>) {
    setSaveError(null);
    try {
      setData(await work());
      return true;
    } catch (e) {
      setSaveError(e as Error);
      return false;
    }
  }

  if (!data) {
    return (
      <div>
        <PageHeader title="Raise" />
        <div className="mx-8 max-w-xl">
          {error ? <ErrorNote error={isOffline(error) ? "Your raise shows up here when the server is back." : error} /> : <Bone className="h-40 w-full rounded-lg" />}
        </div>
      </div>
    );
  }

  const open = openInvestors(data);
  const passed = data.investors.filter((i) => i.stage === "passed");
  const now = metrics.data ? startingPoint(metrics.data) : null;
  const left = now && forecast(now, EMPTY_PLAN, today);
  const after = now && data.target.value ? forecast(now, { ...EMPTY_PLAN, raise: { amount: data.target.value, month: monthKey(today) } }, today) : null;

  return (
    <div className="pb-16">
      <PageHeader
        title="Raise"
        subtitle={scanning ? "Reading your investor emails…" : data.scanned_at ? `Read from your email ${timeAgo(data.scanned_at)}` : undefined}
        actions={
          <Button onClick={() => void scan()} loading={scanning}>
            {!scanning && <RefreshCw className="h-3.5 w-3.5" />} Read my email again
          </Button>
        }
      />
      <div className="mx-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="grid min-w-0 gap-4">
          {noMail && (
            <Card className="p-5">
              <p className="mb-3 max-w-lg text-sm leading-relaxed text-muted">Link Gmail, and FundaOS finds your investors, the round and where each conversation stands. Until then you can add them by hand.</p>
              <Button variant="primary" onClick={() => navigate(settingsLink("gmail"))}>
                Link Gmail
              </Button>
            </Card>
          )}
          <ErrorNote error={saveError ?? problem} />
          <Card className="py-5">
            <div className="flex items-center justify-between pl-6 pr-4">
              <CardTitle>Who is likely to invest</CardTitle>
              <Button variant="ghost" onClick={() => setAdding(!adding)} aria-expanded={adding}>
                <Plus className="h-3.5 w-3.5" /> Add an investor
              </Button>
            </div>
            {adding && <AddInvestor onAdd={(patch) => save(() => api.changeInvestor(patch))} onClose={() => setAdding(false)} />}
            {open.length === 0 && <p className="px-6 pt-3 text-sm text-subtle">{scanning ? "Looking through your email…" : "No investors yet. They show up here when they write to you."}</p>}
            <ul className="mt-2 px-3">
              {open.map((i) => (
                <InvestorRow key={i.email} investor={i} onChange={(patch) => void save(() => api.changeInvestor({ email: i.email, ...patch }))} />
              ))}
            </ul>
            <p className="px-6 pt-3 text-xs leading-relaxed text-subtle">
              Ranked by how far you've got with them and how recently they wrote. It's a guide for who to call next, not a forecast.
            </p>
          </Card>
          {passed.length > 0 && (
            <Card className="py-5">
              <div className="px-6">
                <CardTitle>Passed this time</CardTitle>
              </div>
              <ul className="mt-2 px-3">
                {passed.map((i) => (
                  <InvestorRow key={i.email} investor={i} onChange={(patch) => void save(() => api.changeInvestor({ email: i.email, ...patch }))} />
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card className="p-6">
          <CardTitle>The round</CardTitle>
          <label className="mt-4 block text-xs text-subtle">
            Round
            <select value={data.round.value ?? ""} onChange={(e) => void save(() => api.changeRaise({ round: (e.target.value || null) as Round | null }))} className={cn(field, "mt-1 block w-full")}>
              <option value="">Not raising yet</option>
              {ROUNDS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-xs text-subtle">
            <Origin of={data.round} reset={() => void save(() => api.changeRaise({ round: null }))} />
          </p>
          <div className="mt-4 text-xs text-subtle">
            Target
            <Amount value={data.target.value} label="Target" onSave={(target) => void save(() => api.changeRaise({ target }))} className="mt-1 block w-full" />
          </div>
          <p className="mt-1 text-xs text-subtle">
            <Origin of={data.target} reset={() => void save(() => api.changeRaise({ target: null }))} />
          </p>

          <div className="mt-7">
            <div className="tabular text-2xl font-medium tracking-[-0.03em] text-fg">{money(data.committed)}</div>
            <div className="text-xs text-subtle">committed{data.target.value ? ` of ${money(data.target.value)}` : ""}</div>
            {data.target.value !== null && data.target.value > 0 && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-base-3">
                <div className="h-full rounded-full bg-fg" style={{ width: `${Math.min(100, (data.committed / data.target.value) * 100)}%` }} />
              </div>
            )}
          </div>

          {left && (
            <div className="mt-7 space-y-1 text-sm leading-relaxed text-muted">
              <p>
                Runway today: <span className="tabular text-fg">{forecastText(left)}</span>
              </p>
              {after && (
                <p>
                  With the whole round: <span className="tabular text-fg">{forecastText(after)}</span>
                </p>
              )}
              {left.months !== null && (
                <p>
                  {left.months <= MONTHS_TO_RAISE
                    ? "A round often takes six months. Start now, or cut costs first."
                    : `A round often takes six months, so start by ${dateAfter(left.months - MONTHS_TO_RAISE, today).toLocaleDateString(undefined, { month: "long", year: "numeric" })}.`}
                </p>
              )}
              <button onClick={() => navigate("/runway")} className="text-xs text-muted underline underline-offset-4 hover:text-fg">
                Plan it on the runway page
              </button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

type Patch = Omit<Parameters<typeof api.changeInvestor>[0], "email">;

function InvestorRow({ investor: i, onChange }: { investor: Investor; onChange: (patch: Patch) => void }) {
  const navigate = useNavigate();
  const who = i.name || i.email;
  return (
    <li className="group/row flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl py-2.5 pl-3 pr-1 transition-colors duration-150 focus-within:bg-base-3 hover:bg-base-3">
      <div className="min-w-48 flex-1">
        <div className="truncate text-sm font-medium text-fg" title={i.email}>
          {who}
          {i.firm && <span className="font-normal text-subtle"> · {i.firm}</span>}
        </div>
        <div className="truncate text-xs text-subtle" title={i.next_step ?? i.last?.subject ?? undefined}>
          {i.last ? (
            <button onClick={() => navigate(`/inbox?id=${encodeURIComponent(i.last!.id)}`)} title="Open the email" className="hover:text-fg hover:underline hover:underline-offset-4">
              {i.next_step ? `Next: ${i.next_step}` : (i.last.subject ?? "No subject")}
            </button>
          ) : i.next_step ? (
            `Next: ${i.next_step}`
          ) : (
            i.email
          )}
          {i.last?.at && ` · ${timeAgo(i.last.at)}`}
        </div>
      </div>
      <span className="w-20 text-xs text-muted">{i.stage === "passed" || i.stage === "committed" ? "" : i.likelihood}</span>
      {i.stage === "committed" && <Amount value={i.amount ?? null} label={`Amount from ${who}`} onSave={(amount) => onChange({ amount: amount ?? 0 })} className="w-28 text-right" />}
      {i.stage !== "committed" && <span aria-hidden className="hidden w-28 lg:block" />}
      <select value={i.stage} onChange={(e) => onChange({ stage: e.target.value as Stage })} aria-label={`Stage of ${who}`} className={cn(field, "w-36")}>
        {STAGES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button
        onClick={() => onChange({ hidden: true })}
        title="Not an investor"
        aria-label={`${who} is not an investor`}
        className="rounded-md p-1.5 text-subtle opacity-0 hover:bg-base-4 hover:text-fg focus-visible:opacity-100 group-hover/row:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

function AddInvestor({ onAdd, onClose }: { onAdd: (patch: { email: string; name: string; firm?: string; hidden: false }) => Promise<boolean>; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [firm, setFirm] = useState("");
  return (
    <form
      className="mx-5 mt-3 flex flex-wrap items-center gap-2"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onAdd({ email: email.trim(), name: name.trim(), ...(firm.trim() && { firm: firm.trim() }), hidden: false })) onClose();
      }}
    >
      <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" maxLength={200} className={cn(field, "w-40")} />
      <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" maxLength={320} className={cn(field, "w-52")} />
      <input value={firm} onChange={(e) => setFirm(e.target.value)} placeholder="Fund" aria-label="Fund" maxLength={200} className={cn(field, "w-36")} />
      <Button type="submit">Add</Button>
    </form>
  );
}
