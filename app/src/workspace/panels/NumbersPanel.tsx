import { Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Button, smallFieldClass, TextButton } from "../../components/ui";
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
import { Fact, page, useSize } from "./shared";
import Reading from "../../components/Reading";
import { editable } from "../../lib/amount";

const quiet = "press-fill inline-flex h-7 items-center rounded-lg px-2 text-xs text-subtle transition-colors hover:bg-base-3 hover:text-fg";
const solid = "press-fill inline-flex h-7 items-center rounded-lg bg-base-3 px-2.5 text-xs font-medium text-fg transition-colors hover:bg-base-4";

/** A form can open below the edge of a small panel. Kept outside, so it only runs when the form opens. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** As many beside each other as fit, two in a narrow card with room for a second line, and never one alone under three. */
function columns(count: number, width: number, height: number): number {
  const fit = Math.max(1, width >= 220 && width < 540 && height > 160 ? 2 : Math.floor((width + 16) / 128));
  return Math.min(count, count === 4 && fit === 3 ? 2 : fit);
}

export function NumbersPanel({ panel, setConfig, offerUndo }: PanelProps) {
  const numbers = readNumbers(panel.config);
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [measured, width, height] = useSize();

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
      <div className={cn(page, "pt-px")}>
        <SettingsForm submit="Add number" onSubmit={add} />
      </div>
    );
  }

  return (
    <div
      ref={(el) => {
        scroller.current = el;
        measured(el);
      }}
      tabIndex={-1} className={cn(page, "pb-3 outline-none")}>
      {numbers.length < MAX_NUMBERS && !adding && (
        <Fact inset="px-0">
          <Button size="sm" variant="ghost" autoFocus={fresh === "add"} onClick={() => setAdding(true)} title="Add a number">
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
        </Fact>
      )}
      {/* The same columns as Revenue has with as many of them. */}
      <div className={cn("grid gap-4", adding && "hidden")} style={{ gridTemplateColumns: `repeat(${columns(numbers.length, width - 40, height)}, minmax(0, 1fr))` }}>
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
      {adding && (
        <SettingsForm submit="Add number" onSubmit={add} onCancel={() => (setAdding(false), setFresh("add"))} />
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
  const news = !last ? "" : (moved ? `${moved.text} since ${shortDate(moved.since)}` : `First value, ${shortDate(last[0])}`) + (n.goal !== null && n.goal <= 0 ? ` · goal ${format(n.goal, n.unit)}` : "");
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
      <div className="relative">
        <h3 className="truncate text-xs text-subtle" title={n.name}>
          {n.name}
        </h3>
        <button
          onClick={() => setMode("settings")}
          title="Change name, unit or goal"
          aria-label={`Edit ${n.name}`}
          className="press-icon absolute -right-1.5 -top-[5px] flex h-7 w-7 items-center justify-center rounded-lg bg-base-2 text-subtle opacity-0 transition-[color,opacity,scale] hover:text-fg focus-visible:opacity-100 group-hover/number:opacity-100"
        >
          <Pencil className="h-3 w-3" />
        </button>
      </div>
      <div className={cn("mt-1 flex h-8 flex-wrap items-center gap-x-3 overflow-hidden", mode === "value" && "hidden")}>
        <span className={cn("tabular shrink-0 text-2xl font-medium tracking-[-0.03em]", last ? "text-fg" : "text-subtle")}>
          {last ? format(last[1], n.unit) : "—"}
        </span>
        {n.points.length > 1 && <Trend number={n} />}
      </div>
      {mode === "value" ? (
        <ValueForm
          name={n.name}
          was={last && format(last[1], n.unit)}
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
        <div className="mt-0.5 flex items-center gap-2 text-xs text-subtle">
          {last && <span title={news} className="min-w-0 truncate">{n.goal !== null && n.goal > 0 ? `${reached(last[1], n.goal)}% of ${format(n.goal, n.unit)}` : news}</span>}
          <TextButton quiet autoFocus={fresh || used.current} onClick={() => setMode("value")} aria-label={`New value for ${n.name}`} title={due ? `Last one ${daysSince(last[0])} days ago` : undefined} className={cn("flex shrink-0 items-center gap-1.5", last && "text-muted")}>
            {due && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
            {last ? "Update" : "Add the first value"}
          </TextButton>
        </div>
      )}
      {last && n.goal !== null && n.goal > 0 && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-base-3">
          <div className="h-full rounded-full bg-fg transition-[width] duration-300" style={{ width: `${Math.min(100, reached(last[1], n.goal))}%` }} />
        </div>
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
    <div role="img" aria-label={label} title={label} className="relative my-1 mr-1 h-6 min-w-10 max-w-32 flex-1">
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <polyline points={line.map((p) => p.join(",")).join(" ")} fill="none" stroke="rgb(var(--fg-3))" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg" style={{ left: `${x}%`, top: `${y}%` }} />
    </div>
  );
}

const reached = (value: number, goal: number) => Math.max(0, Math.round((value / goal) * 100));

/** What is typed without its sign or unit, for saying what it is read as. */
const size = (text: string) => text.replace(/^\s*[-−–]|[€£%]/g, "");

function ValueForm({
  name,
  was,
  points,
  onSave,
  onRemove,
  onCancel,
}: {
  name: string;
  /** The last value, in the field until something is typed. */
  was?: string;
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
      className="mt-1 scroll-mb-3"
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
      {/* Two lines, so the form fits the lowest card with the number's name still above it. */}
      <div className="flex gap-1.5">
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
          placeholder={was ?? "Value"}
          className={cn(smallFieldClass, "min-w-0", "tabular w-0 min-w-0 flex-1")}
        />
        <button type="submit" className={solid}>
          Save
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-1 gap-y-1.5">
        <input
          type="date"
          value={date}
          max={today()}
          onChange={(e) => setDate(e.target.value)}
          aria-label={`Date for ${name}`}
          className={cn(smallFieldClass, "min-w-0", "tabular w-[116px] grow text-xs text-muted dark:[color-scheme:dark]")}
        />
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
      className="max-w-md scroll-mb-3 space-y-1.5 pt-px"
    >
      {/* On one line where there is room, or the buttons would be out of sight in a low card. */}
      <div className="flex flex-wrap gap-1.5">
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
        className={cn(smallFieldClass, "min-w-0", "w-auto flex-[1_1_170px]")}
      />
      <div className="flex flex-[1_1_170px] gap-1.5">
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
