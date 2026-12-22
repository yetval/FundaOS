import { Loader2, AlertTriangle } from "lucide-react";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { cn } from "../lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  loading = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-[color,background-color,opacity,scale] duration-150 enabled:active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed",
        variant === "primary" && "bg-fg text-bg hover:opacity-90",
        variant === "secondary" && "bg-base-3 text-fg hover:bg-base-4",
        variant === "ghost" && "text-muted hover:text-fg hover:bg-base-3",
        variant === "danger" && "bg-bad text-white hover:brightness-110",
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
    <kbd className={cn("inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-base px-1 text-[10px] leading-none text-subtle", className)}>
      {children}
    </kbd>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-xl bg-base-2", className)}>{children}</div>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin text-subtle", className)} />;
}

export function ErrorNote({ error, className }: { error: Error | string | null | undefined; className?: string }) {
  if (!error) return null;
  const msg = typeof error === "string" ? error : error.message;
  return (
    <div className={cn("flex items-start gap-2 rounded-xl border border-base bg-base-2 px-3 py-2.5 text-sm text-bad", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="selectable">{msg}</span>
    </div>
  );
}

export function Chip({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "accent" | "good" | "bad" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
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
    <span className="relative inline-flex h-2.5 w-2.5">
      {status === "down" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-bad opacity-60" />}
      <span
        className={cn(
          "relative inline-flex h-2.5 w-2.5 rounded-full",
          status === "up" && "bg-good",
          status === "down" && "bg-bad",
          status === "unknown" && "bg-base-3",
        )}
      />
    </span>
  );
}

export function PageHeader({ title, subtitle, beside, actions }: { title: ReactNode; subtitle?: ReactNode; beside?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-8 pb-5 pt-6">
      <div className="flex min-h-8 min-w-0 items-center gap-5">
        <h1 className="text-[20px] font-medium tracking-[-0.02em] text-fg">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
        {beside}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
