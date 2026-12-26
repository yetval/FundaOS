import { motion } from "framer-motion";
import { Check, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import Boundary from "../components/Boundary";
import { smallFieldClass } from "../components/ui";
import type { BusinessType, Role } from "../lib/api";
import * as cache from "../lib/cache";
import { cn } from "../lib/utils";
import { isFull, MAX_PANELS, type Board } from "./boards";
import { BUSINESS_TYPES, PANELS, suggestedPanels, type PanelDef } from "./catalog";
import { CardKind, OnBoard } from "./onBoard";
import { COMPONENTS } from "./panels";
import { CLOSE, OPEN } from "../lib/motion";

/** How high it stands at the bottom of the window. The toast sits on top of it. The second row of cards is cut above its names, which says that there is more. */
export const GALLERY_HEIGHT = "min(46vh,340px)";

/** Cards to add, each shown with the founder's own data. A click adds one, and a drag puts it where it is dropped. */
export default function CardGallery({
  ref,
  board,
  business,
  role,
  onBusiness,
  onAdd,
  onShow,
  onCarry,
  onClose,
}: {
  ref?: Ref<HTMLElement>;
  board: Board;
  business: BusinessType;
  role: Role;
  onBusiness: (b: BusinessType) => void;
  onAdd: (def: PanelDef) => void;
  /** Brings a card that is already there into view. */
  onShow: (def: PanelDef) => void;
  onCarry: (def: PanelDef, e: React.PointerEvent) => void;
  onClose: () => void;
}) {
  const full = isFull(board);
  const count = (d: PanelDef) => board.panels.filter((p) => p.type === d.type).length;
  const isAdded = (d: PanelDef) => !d.multiple && count(d) > 0;
  const suggested = suggestedPanels(business, role);
  // What can be added comes first, suggestions before the rest. The order holds while the list is open, so nothing moves under the pointer.
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => {
    const rank = (d: PanelDef) => (isAdded(d) ? 2 : suggested.has(d.type) ? 0 : 1);
    setOrder([...PANELS].sort((x, y) => rank(x) - rank(y)).map((d) => d.type));
  }, [business, role, board.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useRef<HTMLUListElement>(null);
  const ready = order.length > 0;
  useEffect(() => {
    if (ready) list.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [ready]);

  return (
    <motion.section
      ref={ref}
      initial={{ opacity: 0, y: 28 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20, transition: CLOSE }}
      transition={OPEN}
      style={{ height: GALLERY_HEIGHT }}
      className="sticky bottom-0 z-20 mt-auto flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-base-3 shadow-[0_-20px_50px_-24px_rgb(0_0_0/0.3)] dark:shadow-[0_-24px_60px_-20px_rgb(0_0_0/0.7)]"
      aria-label="Add a card"
    >
      <div className="flex shrink-0 items-center gap-4 px-6 pb-1 pt-3">
        <h2 className="text-sm font-medium text-fg">Add a card</h2>
        <label className="flex items-center gap-2 text-sm text-subtle">
          Suggestions for
          <select value={business} onKeyDown={(e) => e.key === "Escape" && onClose()} onChange={(e) => onBusiness(e.target.value as BusinessType)} className={cn(smallFieldClass, "w-auto")}>
            {BUSINESS_TYPES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        {full && <span className="text-sm text-muted">{MAX_PANELS} cards is the most.</span>}
        <button onClick={onClose} title="Close" aria-label="Close" className="press-icon ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-subtle -mr-1.5 transition-[color,background-color,scale] hover:bg-base-4 hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <OnBoard value={new Set(board.panels.map((p) => p.type))}>
        <ul ref={list} className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(224px,1fr))] content-start gap-x-3 gap-y-4 overflow-y-scroll pb-5 pl-6 pr-4 pt-2">
          {order.map((type) => {
            const d = PANELS.find((p) => p.type === type)!;
            const added = isAdded(d);
            const Icon = added ? Check : Plus;
            return (
              <li key={type} className="group/tile relative">
                <div className={cn("transition-opacity duration-150", (added || full) && "opacity-45")}>
                  <Preview def={d} />
                </div>
                <div className="mt-2 flex items-center gap-2 text-sm">
                  <span className="truncate font-medium text-fg">{d.name}</span>
                  {suggested.has(type) && !added && <span className="text-2xs text-subtle">Suggested</span>}
                  <Icon aria-hidden className={cn("ml-auto h-4 w-4 shrink-0 text-subtle", !added && !full && "group-hover/tile:text-fg")} />
                </div>
                <button
                  onClick={() => (added ? onShow(d) : onAdd(d))}
                  onPointerDown={(e) => e.button === 0 && !added && !full && onCarry(d, e)}
                  onDragStart={(e) => e.preventDefault()}
                  disabled={full && !added}
                  title={d.description}
                  aria-label={added ? `${d.name}, on the board` : `Add ${d.name}`}
                  aria-description={d.description}
                  className={cn("absolute -inset-1 touch-pan-y rounded-2xl outline-offset-0 transition-shadow duration-150", !added && !full && "cursor-grab hover:shadow-[0_0_0_2px_rgb(var(--fg-3))] active:cursor-grabbing")}
                />
              </li>
            );
          })}
        </ul>
      </OnBoard>
    </motion.section>
  );
}

/** Reading these can cost the founder AI tokens, so a preview only shows them when they are here already. */
const ASKS_AI: Record<string, string> = { brief: "brief", raise: "raise" };

const nothing = () => undefined;

/** The card itself, smaller. It only starts when it scrolls into view. */
function Preview({ def }: { def: PanelDef }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const key = ASKS_AI[def.type];
  const here = useSyncExternalStore(
    (notify) => (key ? cache.subscribe(key, notify) : nothing),
    () => !key || cache.peek(key) !== null,
  );
  useEffect(() => {
    if (!box.current) return;
    const watch = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      setSeen(true);
      watch.disconnect();
    });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const Body = COMPONENTS[def.type];
  const Icon = def.icon;
  let content: ReactNode = null;
  if (def.type === "terminal")
    content = (
      <div className="mx-4 h-full rounded-xl bg-base p-4 font-mono text-sm text-muted">
        $ claude<span className="ml-1 inline-block h-4 w-2 translate-y-0.5 bg-[rgb(var(--fg-3))]" />
      </div>
    );
  else if (!here)
    content = (
      <div className="px-6 text-sm text-subtle">
        <Icon className="mb-3 h-5 w-5" />
        {def.description}
      </div>
    );
  else if (seen && Body) content = <Body panel={{ id: `preview-${def.type}`, type: def.type, title: null, config: {} }} setConfig={nothing} offerUndo={nothing} />;

  return (
    <div ref={box} aria-hidden inert className="card relative h-32 overflow-hidden rounded-xl">
      {/* Laid out at 10/7 of the size it is shown in, and scaled to fit. */}
      <div className="absolute left-0 top-0 h-[142.86%] w-[142.86%] origin-top-left scale-70 overflow-hidden pt-5">
        <CardKind value={def.type}>
          <Boundary instead={() => null}>{content}</Boundary>
        </CardKind>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[rgb(var(--bg-2))] to-transparent" />
    </div>
  );
}
