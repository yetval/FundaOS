import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Bone } from "./ui";

/*
 * The rows in every list. What is in a row stands in fixed columns, so a name and what belongs to it are never at
 * opposite ends of a wide card. No lines between rows and no headings above the columns.
 */

/** Text that can be cut shows whole in a tooltip. */
const whole = (text: ReactNode) => (typeof text === "string" ? text : undefined);

/** Rows fill a little past the text on both sides when the pointer is on them. */
const bleed = "-mx-3 rounded-[10px] px-3 transition-colors";
/** Longer than this, the eye loses the line. Only a card on Home can be wider. */
const measure = "max-w-[880px]";
const pressed = "press-fill row-hover text-left -outline-offset-2";

/**
 * Someone or something, what is known about it, and one thing to do: an investor, an app, an AI company, a post.
 * `name` is a column of its own, or takes the middle too with `nameWidth="fill"`. Give every row of a list the same
 * columns: `value={null}` keeps an empty one. With a name column and a control it needs the wide column of a screen.
 */
export function EntityRow({
  mark,
  name,
  sub,
  nameWidth = 184,
  about,
  aboutSub,
  value,
  control,
  controlWidth = 136,
  shy,
  below,
  quiet = false,
  id,
  className,
}: {
  /** An `AppMark`. */
  mark?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  nameWidth?: number | "fill";
  /** The middle column has to say something, or the row is a name and a button with nothing between them. */
  about?: ReactNode;
  aboutSub?: ReactNode;
  value?: ReactNode;
  /** One control. Another way in goes in `about`, as a word. */
  control?: ReactNode;
  controlWidth?: number;
  /** An `IconButton` that shows when the pointer or the keyboard is on the row. */
  shy?: ReactNode;
  /** What opens under the row: a form, a question, an error. */
  below?: ReactNode;
  /** Over and done with. */
  quiet?: boolean;
  id?: string;
  className?: string;
}) {
  const fill = nameWidth === "fill";
  const columns = [fill ? "minmax(0,1fr)" : `${nameWidth + (mark ? 44 : 0)}px minmax(0,1fr)`, value !== undefined && "88px", control !== undefined && `${controlWidth}px`].filter(Boolean).join(" ");
  const extra = shy && (
    <span data-shy="" className="absolute right-0 top-1/2 -translate-y-1/2 rounded-lg bg-base-2 opacity-0 focus-within:opacity-100 group-hover/entity:opacity-100">
      {shy}
    </span>
  );
  return (
    <li id={id} tabIndex={id ? -1 : undefined} className={cn("group/entity max-w-[904px] outline-none", bleed, shy && "row-hover", className)}>
      <div data-row="entity" className="grid min-h-[52px] items-center gap-x-4 py-1.5 text-sm" style={{ gridTemplateColumns: columns }}>
        <div className={cn("flex min-w-0 items-center gap-3", fill && "relative")}>
          {mark}
          <div className="min-w-0 flex-1">
            <div title={whole(name)} className={cn(fill ? "line-clamp-2" : "truncate", quiet ? "text-subtle" : "text-fg", !quiet && !fill && "font-medium")}>{name}</div>
            {sub && <div title={whole(sub)} className="truncate text-xs text-subtle">{sub}</div>}
          </div>
          {fill && extra}
        </div>
        {!fill && (
          <div className="relative min-w-0">
            {about && <div title={whole(about)} className={cn(aboutSub !== undefined ? "truncate text-sm" : "text-xs", quiet || aboutSub === undefined ? "text-subtle" : "text-muted")}>{about}</div>}
            {aboutSub && <div className="truncate text-xs text-subtle">{aboutSub}</div>}
            {extra}
          </div>
        )}
        {value !== undefined && <div className="min-w-0 text-xs text-muted">{value}</div>}
        {control !== undefined && <div className="flex min-w-0 items-center justify-end gap-2 [&>[data-ghost=sm]:last-child]:-mr-2.5">{control}</div>}
      </div>
      {below}
    </li>
  );
}

/** A fact and what is known about it, on one line of 32px. With `onOpen` the whole line is pressed. */
export function LineRow({ label, title, onOpen, children }: { label: ReactNode; title?: string; onOpen?: () => void; children: ReactNode }) {
  const Line = onOpen ? "button" : "div";
  return (
    <li className={measure}>
      <Line onClick={onOpen} title={title} data-row="line" data-row-press="" className={cn("grid h-8 w-[calc(100%+1.5rem)] grid-cols-[minmax(0,208px)_minmax(0,1fr)] items-center text-sm", bleed, onOpen && pressed)}>
        <span title={whole(label)} className="truncate pr-3 text-muted">{label}</span>
        <span className="flex min-w-0 items-center gap-1 text-subtle">
          <span title={whole(children)} className="truncate">{children}</span>
          {onOpen && <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0" />}
        </span>
      </Line>
    </li>
  );
}

/** A word and its value, or its field with `htmlFor`. For a card in the narrow column. Values go in a `Pairs`. */
export function Pair({ label, htmlFor, children }: { label: ReactNode; htmlFor?: string; children: ReactNode }) {
  const row = "flex min-h-7 items-center justify-between gap-4 text-sm";
  if (htmlFor)
    return (
      <div data-row="pair" className={row}>
        <label htmlFor={htmlFor} className="text-muted">
          {label}
        </label>
        <div className="flex min-w-0 items-center justify-end gap-2">{children}</div>
      </div>
    );
  return (
    <div data-row="pair" className={row}>
      <dt className="min-w-0 text-muted">{label}</dt>
      <dd className="tabular shrink-0 text-right font-medium text-fg">{children}</dd>
    </div>
  );
}

export const Pairs = ({ children, className }: { children: ReactNode; className?: string }) => <dl className={className}>{children}</dl>;

/** Something in a catalog: its logo, who made it, and one line about it. Every tile is 72px high. Goes in a `Tiles`. */
export function Tile({ mark, name, sub, state, title, onOpen, children }: { mark: ReactNode; name: ReactNode; sub?: ReactNode; state?: ReactNode; title?: string; onOpen: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onOpen} title={title ?? whole(children)} data-row-press="" className={cn("flex h-[72px] min-w-0 items-start gap-3 py-2", bleed, pressed)}>
      {mark}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{name}</span>
          {state && <span className="flex shrink-0 items-center gap-1 text-xs text-subtle">{state}</span>}
        </span>
        <span className="block truncate text-xs text-subtle">{sub}</span>
        <span className="block truncate text-xs text-muted">{children}</span>
      </span>
    </button>
  );
}

export const Tiles = ({ children }: { children: ReactNode }) => (
  <div data-tiles="" className="grid grid-cols-2 gap-x-10 gap-y-1 min-[1200px]:grid-cols-3 min-[1640px]:grid-cols-4">
    {children}
  </div>
);

/**
 * Something that needs the founder today: what it is, the facts about it, and what to do. The facts that change the
 * decision come first, such as who is on it already. They go on to a second line when they have to, so none is hidden.
 */
export function DecisionRow({
  title,
  facts,
  stage,
  more,
  shy,
  onOpen,
  onHover,
  children,
}: {
  title: ReactNode;
  facts: string[];
  /** The one of the facts that says where it stands. A little brighter than the others. */
  stage?: string;
  /** Everything about it, for the tooltip. */
  more?: string;
  /** An `IconButton` that shows when the pointer or the keyboard is on the row. */
  shy?: ReactNode;
  onOpen?: () => void;
  onHover?: () => void;
  children?: ReactNode;
}) {
  const Text = onOpen ? "button" : "div";
  return (
    <li data-row="decision" onMouseEnter={onHover} className={cn("group/row relative flex min-h-14 max-w-[904px] items-center gap-4", bleed, (onOpen || shy) && "row-hover")}>
      <Text onClick={onOpen} data-row-press="" className="min-w-0 flex-1 self-stretch py-1.5 text-left -outline-offset-2">
        <span title={whole(title)} className="block truncate text-base font-medium text-fg">
          {title}
        </span>
        <span className="tabular block text-xs text-subtle" title={more}>
          {/* A line breaks between two facts, not in the middle of one. */}
          {facts.map((fact, i) => (
            <span key={i} className={cn("inline-block max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]", fact === stage && "text-muted")}>
              {fact}
              {i < facts.length - 1 && " · "}
            </span>
          ))}
        </span>
      </Text>
      {(children || shy) && (
        <div className="relative flex shrink-0 items-center gap-2">
          {shy && (
            <span data-shy="" className="absolute right-full top-1/2 mr-1 -translate-y-1/2 rounded-lg bg-base-2 opacity-0 focus-within:opacity-100 group-hover/row:opacity-100">
              {shy}
            </span>
          )}
          {children}
        </div>
      )}
    </li>
  );
}

/** An email in a list. `mine` is for what the founder wrote. `extra` is a line under it, for what is going on with it. */
export function MailRow({ name, time, subject, preview, mine = false, extra, on, onOpen, onHover }: { name: string; time: ReactNode; subject: string; preview: string; mine?: boolean; extra?: ReactNode; on: boolean; onOpen: () => void; onHover?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      onMouseEnter={onHover}
      aria-current={on}
      data-row-press=""
      className={cn("press-fill block min-h-[76px] w-full rounded-[10px] px-3 py-[9px] text-left -outline-offset-2 transition-colors", on ? "bg-base-3" : "row-hover")}
    >
      <span className="flex items-center gap-2 text-sm">
        <span dir="auto" title={name} className="min-w-0 flex-1 truncate font-medium text-fg">
          {name}
        </span>
        <span className="shrink-0 text-2xs text-subtle">{time}</span>
      </span>
      <span dir="auto" title={subject} className="block truncate text-sm text-muted">
        {subject}
      </span>
      <span dir={mine ? undefined : "auto"} title={preview} className="block truncate text-xs text-subtle">
        {mine ? (
          <>
            You: <bdi>{preview}</bdi>
          </>
        ) : (
          preview
        )}
      </span>
      {extra && <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">{extra}</span>}
    </button>
  );
}

/** How wide the bones of each row are, so no two look alike. */
const LENGTHS = [
  [62, 44],
  [48, 66],
  [70, 36],
  [54, 58],
];

/**
 * What a list looks like before it is there: the same rows at the same size, so nothing moves when it arrives.
 * It goes inside the real `Card`, under its real title.
 */
export function Skeleton({ row, count = 3, mark = false, label = "Loading" }: { row: "entity" | "line" | "pair" | "tile" | "decision" | "mail" | "figure"; count?: number; mark?: boolean; label?: string }) {
  const rows = Array.from({ length: count }, (_, i) => {
    const [a, b] = LENGTHS[i % LENGTHS.length];
    const text = (width: number, small = b) => (
      <div className="min-w-0 space-y-2" style={{ width: `${width}%` }}>
        <Bone style={{ width: `${a}%` }} />
        <Bone className="h-2.5" style={{ width: `${small}%` }} />
      </div>
    );
    if (row === "entity")
      return (
        <div key={i} className="flex h-[52px] items-center gap-3">
          {mark && <Bone className="h-8 w-8 shrink-0 rounded-lg" />}
          {text(30)}
          {text(40)}
          <Bone className="ml-auto h-7 w-[136px] shrink-0 rounded-lg" />
        </div>
      );
    if (row === "tile")
      return (
        <div key={i} className="flex h-[72px] items-start gap-3 py-2">
          <Bone className="h-9 w-9 shrink-0 rounded-lg" />
          {text(100)}
        </div>
      );
    if (row === "decision")
      return (
        <div key={i} className="flex h-14 items-center">
          {text(80)}
        </div>
      );
    // Its three lines, with the time at the end of the first.
    if (row === "mail")
      return (
        <div key={i} className="space-y-[9px] px-3 py-[13px]">
          <div className="flex h-3 items-center justify-between">
            <Bone className="h-2.5" style={{ width: `${a / 2}%` }} />
            <Bone className="h-2.5 w-10" />
          </div>
          <Bone className="h-2.5" style={{ width: `${a}%` }} />
          <Bone className="h-2.5" style={{ width: `${b + 25}%` }} />
        </div>
      );
    if (row === "figure")
      return (
        <div key={i}>
          <div className="flex h-9 items-center">
            <Bone className="h-6 w-28" />
          </div>
          <div className="flex h-5 items-center">
            <Bone className="h-2.5 w-40" />
          </div>
        </div>
      );
    return (
      <div key={i} className={cn("flex items-center justify-between", row === "line" ? "h-8" : "h-7")}>
        <Bone className="h-2.5" style={{ width: `${b / 2 + 10}%` }} />
        <Bone className="h-2.5 w-16" />
      </div>
    );
  });
  return (
    <div className="appear-late" aria-busy="true" aria-label={label}>
      {row === "tile" ? <Tiles>{rows}</Tiles> : rows}
    </div>
  );
}
