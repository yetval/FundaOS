import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import type { ComponentPropsWithRef, CSSProperties, ReactNode } from "react";
import { cn } from "../lib/utils";

type Variant = "primary" | "secondary" | "ghost";

/** `md` is 32px and stands alone. `sm` is 28px, for rows, the page bar and side cards. */
export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  className,
  children,
  disabled,
  onClick,
  ...rest
}: ComponentPropsWithRef<"button"> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button
      {...rest}
      data-ghost={variant === "ghost" ? size : undefined}
      // Busy, it keeps the focus and takes no click. Switched off it would lose the focus.
      disabled={disabled && !loading}
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cn(
        "press inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[color,background-color,opacity,scale] disabled:opacity-50 disabled:cursor-not-allowed",
        size === "sm" ? "h-7 px-2.5" : "h-8 px-3",
        variant === "primary" && "bg-fg text-bg enabled:hover:opacity-90 disabled:bg-base-3 disabled:text-subtle disabled:opacity-100",
        variant === "secondary" && "bg-base-3 text-fg hover:bg-base-4",
        variant === "ghost" && "text-muted hover:text-fg hover:bg-base-3",
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

/** A button that is only an icon, 28px square. `label` is its name and its tooltip. */
export function IconButton({ label, className, title = label, ...rest }: Omit<ComponentPropsWithRef<"button">, "aria-label"> & { label: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      data-icon-button=""
      {...rest}
      className={cn(
        "press-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-subtle transition-[color,background-color,opacity,scale] hover:bg-base-3 hover:text-fg disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    />
  );
}

/** Words to press, in or under a text. Underlined, unless its place already says what it is. */
export function TextButton({ quiet = false, className, ...rest }: ComponentPropsWithRef<"button"> & { quiet?: boolean }) {
  return <button type="button" {...rest} className={cn("hit transition-[color,opacity] hover:text-fg active:opacity-60 disabled:opacity-50", quiet ? "text-subtle" : "text-muted underline underline-offset-4", className)} />;
}

/** One look for every tab: the screens of a place, the parts of a card, the boards. Also for links that are tabs. */
export const tabClass = (on: boolean) =>
  cn("press-fill flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-sm font-medium transition-colors", on ? "bg-base-4 text-fg" : "text-subtle hover:text-fg");

/** One tab in a `role="tablist"`. The count keeps its place while it loads. */
export function Tab({ on, count, className, children, ...rest }: ComponentPropsWithRef<"button"> & { on: boolean; count?: number | null }) {
  return (
    <button type="button" role="tab" aria-selected={on} {...rest} className={cn(tabClass(on), className)}>
      {children}
      {count !== undefined && <span className="tabular min-w-[1ch] text-xs font-normal text-subtle">{count}</span>}
    </button>
  );
}

/** Things to do at the right end of a line. What has no fill moves out by its padding, so the last word or icon ends where a card's edge or text does. */
export const endClass = "[&>[data-ghost=sm]:last-child]:-mr-2.5 [&>[data-ghost=md]:last-child]:-mr-3 [&>[data-icon-button]:last-child]:-mr-1.5";

/** What a menu or a small dialog beside a button lies on. */
export const menuClass = "appear rounded-[10px] bg-base-3 p-1.5 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]";

/** A line in a menu, 32px. */
export function MenuItem({ className, ...rest }: ComponentPropsWithRef<"button">) {
  return <button type="button" {...rest} className={cn("press-fill menu-hover flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-fg -outline-offset-2 transition-colors disabled:opacity-60", className)} />;
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded bg-base-3 px-1 text-2xs leading-none text-subtle", className)}>
      {children}
    </kbd>
  );
}

/**
 * What a group of things lies on, with its title. The title is in the same place on every card, so no screen sets
 * its own space above it. The end of its line holds one quiet fact, or one thing to do.
 */
export function Card({
  title,
  titleId,
  note,
  tabs,
  fact,
  action,
  className,
  children,
}: {
  title: ReactNode;
  titleId?: string;
  /** A few quiet words right after the title. */
  note?: ReactNode;
  /** `<Tab>`s in the title's place. The title is then only read aloud. */
  tabs?: ReactNode;
  fact?: ReactNode;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 rounded-2xl bg-base-2 px-6 pb-5", className)}>
      <div className="flex h-11 items-center gap-2 pt-1">
        <h2 id={titleId} data-card-title={tabs ? undefined : ""} className={cn(cardTitle, "min-w-0 truncate", tabs && "sr-only")}>
          {title}
        </h2>
        {tabs && (
          <div role="tablist" aria-label={typeof title === "string" ? title : undefined} data-card-title="" className="-ml-2.5 flex gap-1">
            {tabs}
          </div>
        )}
        {note && <span className="min-w-0 truncate text-xs text-subtle">{note}</span>}
        {(fact || action) && <div className={cn("ml-auto flex shrink-0 items-center gap-1 text-xs text-subtle", endClass)}>{action ?? fact}</div>}
      </div>
      {children}
    </div>
  );
}

const box = "w-full rounded-lg border border-edge bg-transparent text-sm text-fg placeholder:text-subtle disabled:opacity-70";
/** One look for every box a founder types in, and every list in a form. */
export const fieldClass = `${box} h-8 px-3`;
/** The same at 28px, for rows, side cards and cards on Home. Its width is up to where it is. */
export const smallFieldClass = `${box} h-7 px-2.5`;
/** The same for more than one line. */
export const areaClass = `${box} px-3 py-2`;
/** A list to pick from in a row. It is filled like a button, because it isn't typed in. */
export const pickFieldClass = "h-7 w-full rounded-lg bg-base-3 px-2.5 text-sm text-fg transition-colors hover:bg-base-4 disabled:opacity-70";

/** One look for what is selected, wherever one or more things can be picked. Picking several adds a 14px check. */
export const pickClass = (on: boolean) => (on ? "bg-base-4 text-fg" : "text-muted hover:text-fg");

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("block h-7 w-fit shrink-0", className)}>
      <img src="/fundaos-on-dark.svg" alt="FundaOS" className="hidden h-full w-auto dark:block" />
      <img src="/fundaos-on-light.svg" alt="FundaOS" className="h-full w-auto dark:hidden" />
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin text-subtle", className)} />;
}

/** Work the founder started, and what it is doing. A list that loads by itself shows a Skeleton instead. */
export function Working({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span role="status" className={cn("flex items-center gap-2 text-xs text-subtle", className)}>
      <Spinner /> {children}
    </span>
  );
}

/** Loads something again. It turns while it does. */
export function RefreshIcon({ busy }: { busy: boolean }) {
  return <RefreshCw aria-hidden className={cn("h-3.5 w-3.5", busy && "animate-spin")} />;
}

/** What went wrong, and a button for what to do about it when there is something to do. */
export function ErrorNote({ error, className, action }: { error: Error | string | null | undefined; className?: string; action?: { label: string; run: () => void } }) {
  if (!error) return null;
  const msg = typeof error === "string" ? error : error.message;
  return (
    <div role="alert" className={cn("flex items-start gap-2 rounded-lg border border-base bg-base-2 px-3 py-2.5 text-sm text-bad", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="selectable min-w-0 flex-1">{msg}</span>
      {action && (
        <button type="button" onClick={action.run} className="-my-0.5 shrink-0 rounded-md px-2 py-0.5 font-medium text-fg hover:bg-base-3">
          {action.label}
        </button>
      )}
    </div>
  );
}

export function Chip({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "accent" | "good" | "bad" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-transparent bg-base-3 px-2 py-0.5 text-xs font-medium",
        tone === "default" && "border-base text-subtle",
        tone === "accent" && "border-base text-muted",
        tone === "good" && "border-transparent text-good bg-[rgb(var(--good)/0.12)]",
        tone === "bad" && "border-transparent text-bad bg-[rgb(var(--bad)/0.12)]",
      )}
    >
      {children}
    </span>
  );
}

/** One line of a loading placeholder. */
export function Bone({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cn("h-3 animate-pulse rounded bg-base-3", className)} style={style} />;
}

export function StatusDot({ status }: { status: "up" | "down" | "unknown" }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {status === "down" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-bad opacity-60" />}
      <span
        className={cn(
          "relative inline-flex h-2 w-2 rounded-full",
          status === "up" && "bg-good",
          status === "down" && "bg-bad",
          status === "unknown" && "bg-subtle",
        )}
      />
    </span>
  );
}

/** What a card is about. The same on Home and on every page. */
export const cardTitle = "text-sm font-medium text-muted";


export { PageHeader } from "./page";
