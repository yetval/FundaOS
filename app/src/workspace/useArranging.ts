import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { verticalCompactor, type Compactor, type Layout } from "react-grid-layout";
import type { LayoutConstraint } from "react-grid-layout/core";
import type { WorkspaceLayoutItem } from "../lib/api";
import { dropped, MAX_ROWS, nextStop, snapped, STOPS, stretched, type Low } from "./arrange";
import { GRID_COLS, type PanelDef } from "./catalog";
import { lowest } from "./sizes";

/** A row and the space under it. */
export const ROW = 36;
export const GAP = 16;

type Item = WorkspaceLayoutItem;
type Min = (id: string) => number;

interface Held {
  id: string;
  from: Item[];
  now: Item[];
  how: "move" | "size";
  left: boolean;
  cancelled: boolean;
}

/** A card on its way from the gallery to the board. */
export interface Carried {
  def: PanelDef;
  id: string;
  x: number;
  y: number;
  /** The board with the card in it, while it is over the board. */
  layout: Item[] | null;
}

const bare = ({ i, x, y, w, h }: Item): Item => ({ i, x, y, w, h });
const quarter = (n: number) => Math.round(n * 4) / 4;

/**
 * Moving and sizing cards by hand. The grid follows the pointer, and arrange.ts says where everything goes,
 * always starting from the board as it was when the card was picked up. So the way there doesn't matter.
 */
export function useArranging({ board, layout, min, low, onDrop }: { board: RefObject<HTMLElement | null>; layout: readonly Item[]; min: Min; low: Low; onDrop: (def: PanelDef, id: string, layout: Item[]) => void }) {
  const held = useRef<Held | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [sizing, setSizing] = useState<{ id: string; w: number } | null>(null);
  const [carried, setCarried] = useState<Carried | null>(null);
  // What the grid calls back with has to see the board of now.
  const now = useRef({ layout, min, low, onDrop });
  now.current = { layout, min, low, onDrop };

  /** Where the pointer is on the board, in columns and rows. */
  function spot() {
    const box = board.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    const x = (pointer.current.x - box.left) / ((box.width + GAP) / GRID_COLS);
    const y = (pointer.current.y - box.top) / (ROW + GAP);
    return { x: quarter(Math.max(0, Math.min(GRID_COLS - 0.25, x))), y: quarter(Math.max(0, y)) };
  }

  useEffect(() => {
    const follow = (e: MouseEvent | TouchEvent) => {
      const at = "touches" in e ? e.touches[0] : e;
      if (at) pointer.current = { x: at.clientX, y: at.clientY };
    };
    // Ahead of the grid, which asks where the pointer is on the same event.
    const events = ["mousedown", "mousemove", "touchstart", "touchmove"] as const;
    events.forEach((e) => window.addEventListener(e, follow, { capture: true, passive: true }));
    // Escape puts the card back and lets go of it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !held.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      held.current.cancelled = true;
      const at = { clientX: pointer.current.x, clientY: pointer.current.y, bubbles: true };
      document.dispatchEvent(new MouseEvent("mousemove", at));
      document.dispatchEvent(new MouseEvent("mouseup", at));
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      events.forEach((e) => window.removeEventListener(e, follow, true));
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const compactor = useMemo(
    (): Compactor => ({
      ...verticalCompactor,
      compact(cards: Layout, cols: number): Layout {
        const h = held.current;
        const card = h && cards.find((c) => c.i === h.id);
        if (!h || !card) return verticalCompactor.compact(cards, cols);
        const { min, low } = now.current;
        const last = h.now.find((c) => c.i === h.id)!;
        if (h.how === "move") h.now = dropped(h.from, h.from.find((c) => c.i === h.id)!, card, min, low);
        else if (card.w !== last.w || card.h !== last.h) h.now = stretched(h.from, h.id, card, min, low, h.left);
        const to = new Map(h.now.map((c) => [c.i, c]));
        return cards.map((c) => ({ ...c, ...to.get(c.i) }));
      },
    }),
    [],
  );

  const constraints = useMemo(
    (): LayoutConstraint[] => [
      {
        name: "arranged",
        // The spot under the pointer decides, not the card's corner, which can be far from it.
        constrainPosition(item) {
          const h = held.current;
          const start = h?.cancelled && h.from.find((c) => c.i === item.i);
          return start ? { x: start.x, y: start.y } : spot();
        },
        constrainSize(item, w, h, handle) {
          const { min, low } = now.current;
          const pulled = held.current?.how === "size" ? held.current : null;
          const start = pulled?.from.find((c) => c.i === item.i);
          if (start && pulled!.cancelled) return { w: start.w, h: start.h };
          const across = handle.includes("e") || handle.includes("w");
          const narrowest = min(item.i);
          let width = item.w;
          if (across && start) width = !STOPS.includes(start.w) && Math.abs(w - start.w) < 1 ? start.w : snapped(w, narrowest);
          else if (across && w !== item.w) width = nextStop(item.w, w - item.w, narrowest);
          return { w: width, h: handle.includes("s") ? Math.min(MAX_ROWS, Math.max(low(item.i, width), h)) : item.h };
        },
      },
    ],
    [],
  );

  function pickUp(how: Held["how"], id: string, cards: Layout, node?: HTMLElement) {
    const from = cards.map(bare);
    held.current = { id, from, now: from, how, left: /-(s?w)\b/.test(node?.className ?? ""), cancelled: false };
    const box = document.getElementById(`panel-${id}`)?.getBoundingClientRect();
    if (how === "size") return setSizing({ id, w: from.find((c) => c.i === id)!.w });
    if (!box || !board.current) return;
    // In the hand a card keeps its size, and a big one gets smaller so the board stays in view.
    const { style } = board.current;
    style.setProperty("--held-w", `${box.width}px`);
    style.setProperty("--held-h", `${box.height}px`);
    style.setProperty("--held-at", `${pointer.current.x - box.left}px ${pointer.current.y - box.top}px`);
    style.setProperty("--held-scale", String(Math.min(1, Math.max(0.45, Math.min(440 / box.width, 300 / box.height)))));
    // Not before now: the grid already calls a card dragged when it is only pressed.
    board.current.dataset.held = "";
  }

  function letGo() {
    held.current = null;
    delete board.current?.dataset.held;
    setSizing(null);
  }

  /** Follows a card from the gallery. A press that doesn't move is a click, and none of this. */
  const dragged = useRef(false);
  const stopCarrying = useRef<(() => void) | null>(null);
  useEffect(() => () => stopCarrying.current?.(), []);
  function carry(def: PanelDef, id: string, start: { clientX: number; clientY: number }, edge: () => number) {
    let on = false;
    let frame = 0;
    let at = { x: start.clientX, y: start.clientY };
    let last: Carried | null = null;
    dragged.current = false;
    const scroller = board.current?.closest("main");
    const show = () => {
      const box = board.current?.getBoundingClientRect();
      const over = box && at.y < edge() && at.x > box.left - 24 && at.x < box.right + 24;
      pointer.current = at;
      const layout = over ? dropped(now.current.layout, { i: id, w: def.w, h: def.h }, spot(), (i) => (i === id ? def.minW : now.current.min(i)), (i, w) => (i === id ? lowest(def.type, w) : now.current.low(i, w))) : null;
      setCarried((last = { def, id, ...at, layout }));
    };
    const scroll = () => {
      const main = scroller?.getBoundingClientRect();
      if (scroller && main) {
        const by = at.y < main.top + 90 ? -10 : at.y > edge() - 50 && at.y < edge() + 10 ? 10 : 0;
        const was = scroller.scrollTop;
        if (by) scroller.scrollTop += by;
        if (scroller.scrollTop !== was) show();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      at = { x: e.clientX, y: e.clientY };
      if (!on) {
        if (Math.hypot(at.x - start.clientX, at.y - start.clientY) < 6) return;
        on = dragged.current = true;
        frame = requestAnimationFrame(scroll);
      }
      show();
    };
    const stop = () => {
      stopCarrying.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
      window.removeEventListener("keydown", key, true);
      setCarried(null);
    };
    const up = () => {
      const drop = last;
      stop();
      if (drop?.layout) now.current.onDrop(def, id, drop.layout);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !on) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      stop();
    };
    stopCarrying.current?.();
    stopCarrying.current = stop;
    // The click of this press comes right after it ends. The next one, or Enter, is a new one.
    window.addEventListener("pointerup", () => window.setTimeout(() => (dragged.current = false), 0), { once: true });
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", key, true);
  }

  return {
    compactor,
    constraints,
    pickUp,
    letGo,
    /** The width a card is being pulled to. */
    sizing,
    onSizing: (id: string) => {
      const w = held.current?.now.find((c) => c.i === id)?.w;
      if (w) setSizing((s) => (s?.w === w ? s : { id, w }));
    },
    carry,
    carried,
    /** Whether the press that just ended was a drag, so its click doesn't add the card again. */
    wasDragged: () => dragged.current,
  };
}
