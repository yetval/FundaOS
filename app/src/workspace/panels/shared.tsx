import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Bone, Button, TextButton } from "../../components/ui";
import { cn } from "../../lib/utils";
import type { Brief } from "../../lib/api";
import * as cache from "../../lib/cache";
import { settingsLink, type SettingsPart } from "../../lib/settings";
import { useCardKind, useOnBoard } from "../onBoard";

/** The end of the card's title row, while it shows its title. */
export const FactPlace = createContext<HTMLElement | null>(null);

/**
 * One quiet fact or one thing to do, at the end of the title row like on every other card. Without a title it is the
 * card's first line, and `inset` is what is missing there to stand under the other words: 12px in a list.
 */
export function Fact({ children, inset = "px-3" }: { children: ReactNode; inset?: "px-0" | "px-3" | "px-6" }) {
  const place = useContext(FactPlace);
  return place ? createPortal(children, place) : <div className={cn("mb-1 flex min-h-5 items-center text-xs text-subtle [&>[data-ghost=sm]]:-ml-2.5", inset)}>{children}</div>;
}

/** How big something is, before it is first painted. */
export function useSize(): [ref: (el: HTMLElement | null) => void, width: number, height: number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState([0, 0]);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setSize((was) => (was[0] === el.clientWidth && was[1] === el.clientHeight ? was : [el.clientWidth, el.clientHeight]));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, size[0], size[1]];
}

/** The least room four numbers side by side need. In less, they stand under each other. */
export const TILES = 580;

/** A list narrower than this is a quarter of a small window, and shows a little less. */
export const NARROW = 240;

/** What a card scrolls in. It keeps the 8px of its scrollbar, so nothing moves when there is more than fits. */
export const page = "h-full overflow-y-scroll overflow-x-hidden pb-5 pl-6 pr-4";
/** The same for a list, and its rows: 52 high with two lines, 32 with one. Their text starts where the title does. */
export const list = "h-full overflow-y-scroll overflow-x-hidden pb-5 pl-3 pr-1";
const base = "press-fill row-hover w-full rounded-[10px] px-3 text-left -outline-offset-2 transition-colors";
export const row = `${base} block py-[7px]`;
export const line = `${base} flex h-8 items-center gap-3 text-sm`;

/** A list with nothing in it, in the place its first line would have. */
export const Nothing = ({ children }: { children: ReactNode }) => <p className="px-6 pt-1 text-sm text-subtle">{children}</p>;

/** The outline of what is coming, for a card that is still loading: the same rows, in the same places. */
export function Loading() {
  const kind = useCardKind();
  const [measured, width, height] = useSize();
  const rows = [
    [38, 72],
    [46, 58],
    [34, 66],
  ];
  const outline = () => {
    if (kind === "metrics" && width >= TILES)
      return (
        <div className="grid grid-cols-3 gap-4">
          {rows.map(([w]) => (
            <div key={w}>
              <div className="flex h-[18px] items-center"><Bone className="h-2.5 w-16" /></div>
              <div className="mt-1 flex h-8 items-center"><Bone className="h-6 w-24" /></div>
              <div className="mt-0.5 flex h-[18px] items-center"><Bone className="h-2.5 w-20" /></div>
            </div>
          ))}
        </div>
      );
    if (kind === "metrics")
      return (
        <>
          <div className="flex h-8 items-center"><Bone className="h-6 w-36" /></div>
          <div className="mb-2 flex h-[18px] items-center"><Bone className="h-2.5 w-20" /></div>
          {[28, 16].map((w) => <Ends key={w} first={w} className="h-7" />)}
        </>
      );
    if (kind === "runway")
      return (
        <div className="flex h-full flex-col">
          <div className="flex h-9 items-center"><Bone className="h-7 w-32" /></div>
          <div className="flex h-6 items-center"><Bone className="h-2.5 w-40" /></div>
          <Bone className="mb-2 mt-4 h-auto min-h-16 flex-1" />
          <div className="mt-4 flex h-5 items-center"><Bone className="h-2.5 w-3/5" /></div>
          <div className="mt-4 flex h-7 items-center justify-between"><Bone className="h-7 w-32 rounded-lg" /><Bone className="h-7 w-28 rounded-lg" /></div>
        </div>
      );
    if (kind === "raise")
      return (
        <>
          <div className="flex h-8 items-center"><Bone className="h-6 w-28" /></div>
          <div className="my-2 flex h-[18px] items-center"><Bone className="h-1.5 flex-1 rounded-full" /></div>
          {[44, 52, 40].map((w) => <Ends key={w} first={w} className="h-7" />)}
        </>
      );
    if (kind === "ai_usage")
      return (
        <>
          <div className="flex h-9 items-center"><Bone className="h-7 w-24" /></div>
          <div className="flex h-5 items-center"><Bone className="h-2.5 w-44" /></div>
          <div className="mt-4 flex h-[18px] items-center"><Bone className="h-1.5 flex-1 rounded-full" /></div>
        </>
      );
    if (kind === "investors")
      return (
        <>
          <div className="flex h-5 items-center"><Bone className="w-3/5" /></div>
          <Bone className="mt-3 h-7 w-24 rounded-lg" />
        </>
      );
    if (kind === "systems" || kind === "github") return [46, 34, 40].slice(kind === "systems" ? 1 : 0).map((w) => <Ends key={w} first={w} dot={kind === "systems"} className="h-8" />);
    // Only whole rows, like the ones that come.
    return rows.slice(0, Math.max(1, Math.floor((height - 20) / 52))).map(([w, v]) => (
      <div key={w} className="flex h-[52px] items-start gap-3 py-[7px]">
        {kind === "meetings" && <div className="flex h-5 w-[60px] shrink-0 items-center"><Bone className="h-2.5 w-12" /></div>}
        <div className="min-w-0 flex-1">
          <div className="flex h-5 items-center"><Bone style={{ width: `${w}%` }} /></div>
          <div className="flex h-[18px] items-center"><Bone className="h-2.5" style={{ width: `${v}%` }} /></div>
        </div>
      </div>
    ));
  };
  return (
    <div ref={measured} className="appear-late h-full overflow-hidden px-6 pb-5" aria-busy="true" aria-label="Loading">
      {outline()}
    </div>
  );
}

/** Something at both ends of a line. */
const Ends = ({ first, dot, className }: { first: number; dot?: boolean; className: string }) => (
  <div className={cn("flex items-center gap-2.5", className)}>
    {dot && <Bone className="h-2 w-2 rounded-full" />}
    <Bone className="h-2.5" style={{ width: `${first}%` }} />
    <Bone className="ml-auto h-2.5 w-14" />
  </div>
);

const briefChanged = (fn: () => void) => cache.subscribe("brief", fn);

/** Nothing set up yet: what would show here, and the way to it. When the brief on this board already asks, the way is only a few words. */
export function SetUp({ to, action, children }: { to: string; action: string; children: ReactNode }) {
  const navigate = useNavigate();
  const withBrief = useOnBoard().has("brief");
  // While the brief is on its way too, or a button would show for a moment.
  const asked = useSyncExternalStore(briefChanged, () => cache.peek<Brief>("brief")?.items.some((i) => i.kind === "connect" && settingsLink(i.ref_id as SettingsPart) === to) ?? true);
  return (
    <div className={page}>
      <p className="max-w-sm text-sm text-subtle">{children}</p>
      {withBrief && asked ? (
        <TextButton className="mt-2 text-sm" onClick={() => navigate(to)}>
          {action}
        </TextButton>
      ) : (
        <Button size="sm" className="mt-3" onClick={() => navigate(to)}>
          {action}
        </Button>
      )}
    </div>
  );
}
