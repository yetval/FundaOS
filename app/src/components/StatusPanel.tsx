import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Brand, Button, Spinner, TextButton } from "./ui";

type Action = { label: string; onClick: () => void; busy?: boolean };

/** Buttons under each other, as wide as the frame. */
export const wideClass = "h-10 w-full";

/**
 * The one frame for everything that is there before the app is, or in its place: the first screen, signing in, and what
 * went wrong with the server. The logo is at the same height in all of them, so nothing jumps when one follows another.
 */
export function StartFrame({ inside = false, className, children }: { inside?: boolean; className?: string; children: ReactNode }) {
  const Frame = inside ? "div" : "main"; // in place of one screen, the app around it has a main of its own
  return (
    <div className="flex h-full overflow-y-scroll bg-base px-6">
      <Frame data-frame="" className={cn("mx-auto h-fit w-full max-w-[22rem] pb-8 pt-[clamp(1.5rem,25vh-5rem,13rem)]", className)}>
        {!inside && <Brand className="mb-9 h-9" />}
        {children}
      </Frame>
    </div>
  );
}

export interface StatusPanelProps {
  title: string;
  description?: string;
  /** What the server or the log said, word for word. */
  detail?: string;
  loading?: boolean;
  /** In place of one screen, with the top bar still there. */
  inside?: boolean;
  primaryAction?: Action;
  secondaryAction?: Action;
  /** The last way out. */
  quietAction?: Action;
  /** A form. With `formFirst` it is what to do, and stands before the buttons. */
  children?: ReactNode;
  formFirst?: boolean;
  className?: string;
}

/** One thing that went on or went wrong, and what to do about it. */
export default function StatusPanel({ title, description, detail, loading = false, inside, primaryAction, secondaryAction, quietAction, children, formFirst = false, className }: StatusPanelProps) {
  const form = children && <div className="mt-6">{children}</div>;
  return (
    <StartFrame inside={inside} className={className}>
      <div role={loading ? "status" : "alert"}>
        <h1 className="flex items-center gap-3 text-2xl font-medium tracking-[-0.02em] text-fg">
          {title}
          {loading && <Spinner className="h-5 w-5 shrink-0" />}
        </h1>
        {description && <p className="mt-2.5 text-sm leading-relaxed text-muted">{description}</p>}
        {detail && <p className="selectable mt-4 max-h-32 overflow-y-auto whitespace-pre-line rounded-lg bg-base-2 px-3 py-2.5 text-xs text-muted [overflow-wrap:anywhere]">{detail}</p>}
      </div>
      {formFirst && form}
      {(primaryAction || secondaryAction) && (
        <div className={cn("grid gap-2.5", formFirst ? "mt-2.5" : "mt-6")}>
          {primaryAction && (
            <Button variant="primary" className={wideClass} loading={primaryAction.busy} onClick={primaryAction.onClick}>
              {primaryAction.label}
            </Button>
          )}
          {secondaryAction && (
            <Button className={wideClass} onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          )}
        </div>
      )}
      {!formFirst && form}
      {quietAction && (
        <TextButton quiet className="mt-6 text-xs" onClick={quietAction.onClick}>
          {quietAction.label}
        </TextButton>
      )}
    </StartFrame>
  );
}
