import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { endClass } from "./ui";

/**
 * The 40px under the top bar, the same on every screen. The first card starts 8px below it, 96px from the top.
 * The top bar already says where the founder is, so `title` is only read aloud unless nothing else says it.
 */
export function PageBar({
  title,
  showTitle = false,
  left,
  status,
  actions,
  className,
}: {
  title: string;
  showTitle?: boolean;
  /** What the top bar doesn't say: tabs, a date, a state in a few words. */
  left?: ReactNode;
  /** One quiet line beside the actions. It grows to the left, so nothing moves when it arrives. */
  status?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("relative mb-2 flex h-10 shrink-0 items-center gap-1", className)}>
      <h1 className={showTitle ? "text-sm font-medium text-fg" : "sr-only"}>{title}</h1>
      {left}
      <div className={cn("ml-auto flex min-w-0 shrink-0 items-center gap-1 pl-4", endClass)}>
        <span className="mr-1.5 truncate text-xs text-subtle last:mr-0 empty:hidden">{status}</span>
        {actions}
      </div>
    </div>
  );
}

/** A screen: its bar, and what is on it. Loading, empty and failed screens use it too, so the bar is there at once. */
export function Page({ children, ...bar }: Omit<Parameters<typeof PageBar>[0], "className"> & { children: ReactNode }) {
  return (
    <div className="px-8 pb-10">
      <PageBar {...bar} />
      {children}
    </div>
  );
}

const stack = "grid min-w-0 grid-cols-1 gap-4";

/**
 * The columns of a screen, on the same twelve as the boards on Home: two thirds and a third. A wide window gets a column
 * more instead of longer lines, so a list never gets wider than 880px. `extra` is a third group. Until there is room
 * beside the others it is under the first one, or under `side`. `keep` is for a chart or a text, which can use the room.
 */
export function Columns({ children, side, extra, extraUnder = "side", keep = false }: { children: ReactNode; side: ReactNode; extra?: ReactNode; extraUnder?: "main" | "side"; keep?: boolean }) {
  if (!extra)
    return (
      <div className="grid grid-cols-12 items-start gap-4">
        <div className={cn(stack, "col-span-8", !keep && "min-[1640px]:col-span-6")}>{children}</div>
        <div className={cn(stack, "col-span-4", !keep && "min-[1640px]:col-span-6")}>{side}</div>
      </div>
    );
  const under = extraUnder === "main";
  const third = <div className={cn(stack, "row-start-2 min-[1640px]:col-[10/13] min-[1640px]:row-start-1", under ? "col-[1/9]" : "col-[9/13]")}>{extra}</div>;
  // In the order it is read, which is also the order Tab goes in.
  return (
    <div className="grid grid-cols-12 grid-rows-[auto_1fr] items-start gap-4">
      <div className={cn(stack, "col-[1/9] min-[1640px]:col-[1/7] min-[1640px]:row-[1/2]", under ? "row-[1/2]" : "row-[1/3]")}>{children}</div>
      {under && third}
      <div className={cn(stack, "col-[9/13] min-[1640px]:col-[7/10] min-[1640px]:row-[1/2]", under ? "row-[1/3]" : "row-[1/2]")}>{side}</div>
      {!under && third}
    </div>
  );
}

/** The old shape of a page's top, until Inbox moves to `Page`. It has its own space at the sides. */
export function PageHeader({ title, beside, actions }: { title: string; beside?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="px-8">
      <PageBar title={title} left={beside} actions={actions} />
    </div>
  );
}
