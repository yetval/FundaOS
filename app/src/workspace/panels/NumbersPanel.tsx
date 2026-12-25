import { Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { smallFieldClass } from "../../components/ui";
import { cn } from "../../lib/utils";
import { putBackItems } from "../boards";
import { newPanelId } from "../catalog";
import {
  MAX_NUMBERS,
  UNITS,
  addPoint,
  change,
  daysSince,
  format,
  parseValue,
  readNumbers,
  shortDate,
  today,
  trend,
  trim,
  type OwnNumber,
  type Point,
  type Unit,
} from "../numbers";
import type { PanelProps } from "./types";
import Reading from "../../components/Reading";
import { editable } from "../../lib/amount";

const quiet = "press-fill inline-flex h-7 items-center rounded-lg px-2 text-xs text-subtle transition-colors hover:bg-base-3 hover:text-fg";
const solid = "press-fill inline-flex h-7 items-center rounded-lg bg-base-3 px-2.5 text-xs font-medium text-fg transition-colors hover:bg-base-4";

/** A form can open below the edge of a small panel. Kept outside, so it only runs when the form opens. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

export function NumbersPanel({ panel, setConfig, offerUndo }: PanelProps) {
  const numbers = readNumbers(panel.config);
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const save = (next: OwnNumber[]) => setConfig({ numbers: trim(next) });

  function add(patch: NumberSettings) {
    const id = newPanelId("number");
    save([...numbers, { id, points: [], ...patch }]);
    setFresh(id);
    setAdding(false);
  }

  function remove(n: OwnNumber) {
    offerUndo(`${n.name} removed`, (config) => ({ numbers: trim(putBackItems(numbers, readNumbers(config))) }));
    save(numbers.filter((x) => x.id !== n.id));
    scroller.current?.focus();
  }

  if (numbers.length === 0) {
    return (
      <div className="h-full overflow-y-auto px-6 pb-4 pt-px">
        <SettingsForm submit="Add number" onSubmit={add} />
      </div>
    );
  }

  return (
    <div ref={scroller} tabIndex={-1} className="h-full overflow-y-auto px-6 pb-4 pt-px outline-none">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-x-4 gap-y-6">
        {numbers.map((n) => (
          <NumberTile
            key={n.id}
            number={n}
            fresh={n.id === fresh}
            onChange={(patch) => save(numbers.map((x) => (x.id === n.id ? { ...x, ...patch } : x)))}
            onRemove={() => remove(n)}
          />
        ))}
      </div>
      {adding ? (
        <div className="mt-5 max-w-sm">
          <SettingsForm submit="Add number" onSubmit={add} onCancel={() => (setAdding(false), setFresh("add"))} />
        </div>
      ) : (
        numbers.length < MAX_NUMBERS && (
          <button autoFocus={fresh === "add"} onClick={() => setAdding(true)} className={cn(quiet, "-ml-2 mt-3 flex items-center gap-1.5")}>
            <Plus className="h-3.5 w-3.5" /> Add a number
          </button>
        )
      )}
    </div>
  );
}

function NumberTile({
  number: n,
  fresh,
  onChange,
  onRemove,
}: {
  number: OwnNumber;
  /** Just added, so its first value comes next. */
  fresh: boolean;
  onChange: (patch: Partial<OwnNumber>) => void;
  onRemove: () => void;
}) {
  const [mode, setMode] = useState<"show" | "value" | "settings">("show");
  const used = useRef(false);
  const last = n.points[n.points.length - 1];
  const moved = change(n);
  const due = last && daysSince(last[0]) >= 7;
  if (mode !== "show") used.current = true; // the button takes the focus back when its form closes

  if (mode === "settings") {
    return (
      <SettingsForm
        start={n}
        submit="Save"
        onSubmit={(patch) => {
          onChange(patch);
          setMode("show");
        }}
        onCancel={() => setMode("show")}
        onRemove={onRemove}
      />
    );
  }

  return (
    <section aria-label={n.name} className="group/number min-w-0">
      <div className="flex items-center gap-1">
        <h3 className="truncate text-xs text-subtle" title={n.name}>
          {n.name}
        </h3>
        <button
          onClick={() => setMode("settings")}
          title="Change name, unit or goal"
          aria-label={`Edit ${n.name}`}
          className="press-icon -my-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-subtle opacity-0 transition-[color,opacity,scale] hover:text-fg focus-visible:opacity-100 group-hover/number:opacity-100"
        >
          <Pencil className="h-3 w-3" />
        </button>
      </div>
      <div className="mt-1 flex items-center gap-3">
        <span className={cn("tabular shrink-0 text-2xl font-medium tracking-[-0.03em]", last ? "text-fg" : "text-subtle")}>
          {last ? format(last[1], n.unit) : "—"}
        </span>
        {n.points.length > 1 && <Trend number={n} />}
      </div>
      {last && (
        <div className="mt-0.5 truncate text-xs text-subtle">
          {moved ? `${moved.text} since ${shortDate(moved.since)}` : `First value, ${shortDate(last[0])}`}
        </div>
      )}
      {last && n.goal !== null && <Goal value={last[1]} goal={n.goal} unit={n.unit} />}
      {mode === "value" ? (
        <ValueForm
          name={n.name}
          points={n.points}
          onSave={(date, value) => {
            onChange({ points: addPoint(n.points, date, value) });
            setMode("show");
          }}
          onRemove={(date) => {
            onChange({ points: n.points.filter(([d]) => d !== date) });
            setMode("show");
          }}
          onCancel={() => setMode("show")}
        />
      ) : (
        <button autoFocus={fresh || used.current} onClick={() => setMode("value")} aria-label={`New value for ${n.name}`} className={cn(quiet, "-ml-2 mt-1.5 flex items-center gap-1.5 whitespace-nowrap")}>
          {due && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
          {last ? "New value" : "Add the first value"}
          {due && <span className="font-normal">· {daysSince(last[0])} days ago</span>}
        </button>
      )}
    </section>
  );
}

function Trend({ number: { name, points, unit } }: { number: OwnNumber }) {
  const line = trend(points);
  const [x, y] = line[line.length - 1];
  const [first, last] = [points[0], points[points.length - 1]];
  const label = `${name}: ${format(first[1], unit)} (${shortDate(first[0])}) to ${format(last[1], unit)} (${shortDate(last[0])})`;
  return (
    <div role="img" aria-label={label} title={label} className="relative h-6 min-w-10 max-w-32 flex-1">
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <polyline points={line.map((p) => p.join(",")).join(" ")} fill="none" stroke="rgb(var(--fg-3))" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg" style={{ left: `${x}%`, top: `${y}%` }} />
    </div>
  );
}

function Goal({ value, goal, unit }: { value: number; goal: number; unit: Unit }) {
  if (goal <= 0) return <div className="mt-1.5 text-xs text-subtle">Goal {format(goal, unit)}</div>;
  const share = Math.max(0, Math.round((value / goal) * 100));
  return (
    <div className="mt-2">
      <div className="h-1 overflow-hidden rounded-full bg-base-3">
        <div className="h-full rounded-full bg-fg transition-[width] duration-300" style={{ width: `${Math.min(100, share)}%` }} />
      </div>
      <div className="tabular mt-1 truncate text-xs text-subtle">
        {share}% of {format(goal, unit)}
      </div>
    </div>
  );
}

/** What is typed without its sign or unit, for saying what it is read as. */
const size = (text: string) => text.replace(/^\s*[-−–]|[€£%]/g, "");

function ValueForm({
  name,
  points,
  onSave,
  onRemove,
  onCancel,
}: {
  name: string;
  points: Point[];
  onSave: (date: string, value: number) => void;
  onRemove: (date: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const replaces = points.find(([d]) => d === date);

  return (
    <form
      ref={reveal}
      noValidate
      className="mt-2 scroll-mb-3"
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const value = parseValue(text, name);
          if (value === null) return setError("Type a number first.");
          if (!date || date > today()) return setError("Pick today or an earlier day.");
          onSave(date, value);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <div className="flex flex-wrap gap-1.5">
        <input
          autoFocus
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          inputMode="decimal"
          maxLength={24}
          aria-label={`Value for ${name}`}
          placeholder="Value"
          className={cn(smallFieldClass, "min-w-0", "tabular w-0 min-w-20 flex-1")}
        />
        <input
          type="date"
          value={date}
          max={today()}
          onChange={(e) => setDate(e.target.value)}
          aria-label={`Date for ${name}`}
          className={cn(smallFieldClass, "min-w-0", "tabular w-[116px] grow text-xs text-muted dark:[color-scheme:dark]")}
        />
      </div>
      <div className="mt-1.5 flex items-center gap-1">
        <button type="submit" className={solid}>
          Save
        </button>
        <button type="button" onClick={onCancel} className={quiet}>
          Cancel
        </button>
      </div>
      <Reading text={size(text)} sign="" />
      {error ? (
        <p role="alert" className="mt-1 text-xs text-bad">
          {error}
        </p>
      ) : (
        replaces && (
          <p className="mt-1 text-xs text-subtle">
            Replaces the value from {shortDate(date)}.{" "}
            <button type="button" onClick={() => onRemove(date)} className="hit text-muted underline underline-offset-2 hover:text-fg">
              Remove it
            </button>
          </p>
        )
      )}
    </form>
  );
}

type NumberSettings = Pick<OwnNumber, "name" | "unit" | "goal">;

const UNIT_NAMES: Record<Unit, string> = { "": "Count", $: "$", "€": "€", "£": "£", "%": "%" };

function SettingsForm({
  start,
  submit,
  onSubmit,
  onCancel,
  onRemove,
}: {
  start?: NumberSettings;
  submit: string;
  onSubmit: (settings: NumberSettings) => void;
  onCancel?: () => void;
  onRemove?: () => void;
}) {
  const [name, setName] = useState(start?.name ?? "");
  const [unit, setUnit] = useState<Unit>(start?.unit ?? "");
  const [goal, setGoal] = useState(start?.goal == null ? "" : `${start.goal < 0 ? "-" : ""}${editable(Math.abs(start.goal)) || "0"}`);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      ref={onCancel && reveal}
      onKeyDown={(e) => e.key === "Escape" && onCancel?.()}
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give it a name first.");
        try {
          onSubmit({ name: name.trim(), unit, goal: parseValue(goal, "The goal") });
        } catch (err) {
          setError((err as Error).message);
        }
      }}
      className="max-w-sm scroll-mb-3 space-y-1.5"
    >
      <input
        autoFocus={Boolean(onCancel)}
        value={name}
        maxLength={60}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        aria-label="Name"
        placeholder="Name, like Orders"
        className={cn(smallFieldClass, "min-w-0", "w-full")}
      />
      <div className="flex gap-1.5">
        <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="Unit" className={cn(smallFieldClass, "min-w-0", "w-20 px-1")}>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {UNIT_NAMES[u]}
            </option>
          ))}
        </select>
        <input
          value={goal}
          onChange={(e) => {
            setGoal(e.target.value);
            setError(null);
          }}
          inputMode="decimal"
          maxLength={24}
          aria-label="Goal, optional"
          placeholder="Goal (optional)"
          className={cn(smallFieldClass, "min-w-0", "tabular w-0 flex-1")}
        />
      </div>
      <Reading text={size(goal)} sign="" />
      {error && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1">
        <button type="submit" className={solid}>
          {submit}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={quiet}>
            Cancel
          </button>
        )}
        {onRemove && (
          <button type="button" onClick={onRemove} className={cn(quiet, "ml-auto")}>
            Remove
          </button>
        )}
      </div>
    </form>
  );
}
