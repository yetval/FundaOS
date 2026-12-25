import { Loader2, AlertTriangle } from "lucide-react";
import type { ComponentPropsWithRef, CSSProperties, ReactNode } from "react";
import { cn } from "../lib/utils";

type Variant = "primary" | "secondary" | "ghost";

export function Button({
  variant = "secondary",
  loading = false,
  className,
  children,
  disabled,
  onClick,
  ...rest
}: ComponentPropsWithRef<"button"> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      // Busy, it keeps the focus and takes no click. Switched off it would lose the focus.
      disabled={disabled && !loading}
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cn(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-[color,background-color,opacity,scale] duration-150 enabled:active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed",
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

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded bg-base-3 px-1 text-2xs leading-none text-subtle", className)}>
      {children}
    </kbd>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-2xl bg-base-2", className)}>{children}</div>;
}

/** One look for every box a founder types in. `border border-edge` is the part a smaller field keeps. */
export const fieldClass =
  "w-full rounded-lg border border-edge bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle disabled:opacity-70";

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

export function PageHeader({ title, subtitle, beside, actions, className }: { className?: string; title: ReactNode; subtitle?: ReactNode; beside?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-4 px-8 pb-5 pt-8", className)}>
      <div className="flex min-h-8 min-w-0 items-center gap-5">
        <h1 className="text-2xl font-medium tracking-[-0.025em] text-fg">{title}</h1>
        {beside}
        {subtitle && <p className="text-sm text-subtle">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** What a card is about. The same on Home and on every page. */
export const cardTitle = "text-sm font-medium text-muted";

export function CardTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className={cardTitle}>
      {children}
    </h2>
  );
}
