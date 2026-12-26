import { AnimatePresence } from "framer-motion";
import { LayoutGrid, Plus, Redo2, SlidersHorizontal, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import ReactGridLayout, { type Layout, type ResizeHandleAxis } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import Boundary from "../components/Boundary";
import { PageBar } from "../components/page";
import { Button, cardTitle, endClass, ErrorNote, IconButton, pickClass } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { api, ApiError, isOffline, type BusinessType, type WorkspacePanel } from "../lib/api";
import { useApp } from "../lib/app";
import { useToday } from "../lib/fresh";
import { isTyping, useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import { isShortcut } from "../lib/access";
import { say } from "../lib/say";
import { cn, modKey } from "../lib/utils";
import CardGallery, { GALLERY_HEIGHT } from "../workspace/CardGallery";
import CardMenu from "../workspace/CardMenu";
import { canMove, MAX_ROWS, moved, nextStop, readingOrder, risen, stretched, tidied, without, type Direction } from "../workspace/arrange";
import { CardKind, OnBoard } from "../workspace/onBoard";
import * as history from "../workspace/history";
import * as steps from "../workspace/steps";
import { keepTyped } from "../workspace/typed";
import { tintOf, titleHidden, WIDTHS } from "../workspace/look";
import { GAP, ROW, useArranging } from "../workspace/useArranging";
import { carriedOver } from "../workspace/carry";
import { lowest, usual } from "../workspace/sizes";
import { useBoardWidth } from "../workspace/useBoardWidth";
import { useMoreBelow } from "../workspace/useMoreBelow";
import { BoardBar, NewBoard } from "../workspace/BoardBar";
import {
  MAX_BOARDS,
  activeBoard,
  addBoard,
  addPanel,
  applyLayout,
  changeBoard,
  changePanel,
  duplicatePanel,
  insertPanel,
  isFull,
  moveBoard,
  putBackBoard,
  putBackPanels,
  removeBoard,
  removePanel,
  setActive,
  toBoards,
  toWorkspace,
  type Board,
  type Boards,
  type Config,
} from "../workspace/boards";
import { GRID_COLS, PANEL_BY_TYPE, buildWorkspace, newPanelId, type PanelDef } from "../workspace/catalog";
import { COMPONENTS } from "../workspace/panels";
import CardError from "../workspace/panels/CardError";
import { FactPlace } from "../workspace/panels/shared";
import type { PanelProps } from "../workspace/panels/types";
import { roleOf } from "../workspace/roles";
import { saver } from "../workspace/saver";
import * as terminals from "../workspace/terminals";
import * as undo from "../workspace/undo";
import { composing } from "../lib/fields";
import { longDay } from "../lib/format";

const sameLayout = (a: Board["layout"], b: Board["layout"]) => {
  const spots = new Map(a.map((l) => [l.i, l]));
  return b.every((l) => {
    const was = spots.get(l.i);
    return !was || (was.x === l.x && was.y === l.y && was.w === l.w && was.h === l.h);
  });
};

/** The same boards when nothing in them is different, so nothing is saved for it. */
const sameContent = (now: Boards, next: Boards) => (JSON.stringify(now) === JSON.stringify(next) ? now : next);

/** Scrolls just enough to show a card, without gliding for someone who asked for less motion. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });

const TYPE_FIRST = new Set(["todo", "numbers", "notes", "ask"]);

// One of each, so the grid isn't told about new settings every time something here changes.
const GRID = { cols: GRID_COLS, rowHeight: ROW, margin: [GAP, GAP] as [number, number], containerPadding: [0, 0] as [number, number] };
const DRAG = { enabled: true, handle: ".panel-drag", cancel: ".panel-no-drag", enableUserSelectHack: false };
const RESIZE = { enabled: true, enableUserSelectHack: false };

const FULL_PAGE: Record<string, string> = { inbox: "/inbox", systems: "/systems", investors: "/updates", runway: "/runway", raise: "/raise", ai_usage: "/models" };

// ---- Panel chrome ----

function PanelFrame({
  panel,
  width,
  customizing,
  onRemove,
  onDuplicate,
  onRename,
  onWidth,
  canMove,
  onMove,
  onLook,
  sizing,
  setConfig,
  offerUndo,
}: PanelProps & {
  width: number;
  customizing: boolean;
  onRemove: () => void;
  /** Left out when there can't be another copy. */
  onDuplicate?: () => void;
  onRename: (title: string) => void;
  onWidth: (w: number) => void;
  canMove: (to: Direction) => boolean;
  onMove: (to: Direction) => void;
  /** Called before the color, title or name changes. */
  onLook: () => void;
  /** The width its edge is being pulled to. */
  sizing?: number;
}) {
  const navigate = useNavigate();
  const def = PANEL_BY_TYPE[panel.type];
  const Body = COMPONENTS[panel.type];
  const [editing, setEditing] = useState(false);
  const title = panel.title || def?.name || panel.type;
  const full = FULL_PAGE[panel.type];
  const bare = titleHidden(panel) && !editing;
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(body);
  const [factPlace, setFactPlace] = useState<HTMLElement | null>(null);
  // The name field is gone after this, and the keyboard goes on from where renaming started.
  const cancelled = useRef(false);
  const doneByKey = () => {
    setEditing(false);
    window.setTimeout(() => frame.current?.querySelector<HTMLElement>("[data-card-menu]")?.focus(), 0);
  };
  const shy = "opacity-0 focus-visible:opacity-100 group-hover/panel:opacity-100";

  const menu = (
    <CardMenu
      title={title}
      width={width}
      minWidth={def?.minW ?? 2}
      tint={tintOf(panel)}
      bare={titleHidden(panel)}
      onWidth={onWidth}
      canMove={canMove}
      onMove={onMove}
      onTint={(tint) => {
        onLook();
        setConfig({ tint });
      }}
      onBare={() => {
        onLook();
        setConfig({ bare: !titleHidden(panel) });
      }}
      onRename={() => setEditing(true)}
      onRemove={onRemove}
      onDuplicate={onDuplicate}
      onOpen={full ? () => navigate(full) : undefined}
      className={customizing ? "" : shy}
    />
  );

  const sized = WIDTHS.find((s) => s.w === sizing);

  return (
    <div
      ref={frame}
      data-tint={tintOf(panel)}
      // The same menu as the dots, from the card's top, or from anywhere on it while customizing.
      onContextMenu={(e) => {
        if (editing || !(e.target as Element).closest(".panel-drag")) return;
        e.preventDefault();
        frame.current?.querySelector<HTMLElement>("[data-card-menu]")?.click();
      }}
      className="card group/panel relative flex h-full flex-col overflow-hidden rounded-2xl"
    >
      {/* The whole card moves while customizing. Otherwise its top does. */}
      <div className={cn("panel-drag flex shrink-0 cursor-grab items-center gap-2 pl-6 pr-3 active:cursor-grabbing", bare ? "h-6" : "h-11 pt-1")}>
        {editing ? (
          <input
            autoFocus
            defaultValue={title}
            maxLength={80}
            aria-label="Card name"
            onFocus={(e) => {
              cancelled.current = false;
              e.target.select();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={(e) => {
              setEditing(false);
              if (cancelled.current) return;
              const name = e.target.value.trim();
              if (name === title) return;
              onLook();
              onRename(name);
            }}
            onKeyDown={(e) => {
              if ((e.key !== "Enter" && e.key !== "Escape") || composing(e)) return;
              cancelled.current = e.key === "Escape";
              e.currentTarget.blur();
              doneByKey();
            }}
            className="panel-no-drag relative z-20 -ml-2 min-w-0 flex-1 rounded-md border border-edge bg-transparent px-2 py-0.5 text-sm text-fg"
          />
        ) : (
          <h2 onDoubleClick={() => setEditing(true)} data-card-title={bare ? undefined : ""} className={cn("min-w-0 flex-1 truncate", cardTitle, bare && "sr-only")}>
            {title}
          </h2>
        )}
        {/* No room is kept for the dots, so a long title or fact in a narrow card has it. */}
        <div className={cn("panel-no-drag z-20 flex shrink-0 items-center justify-end", bare ? "absolute right-3 top-2.5" : "relative", !bare && !customizing && "-ml-2 w-0 group-focus-within/panel:ml-0 group-focus-within/panel:w-7 group-hover/panel:ml-0 group-hover/panel:w-7 [&>*]:shrink-0")}>
          {menu}
          {customizing && (
            <button onClick={onRemove} aria-label={`Remove ${title}`} title="Remove" className="press-icon flex h-7 w-7 items-center justify-center rounded-lg text-subtle transition-[color,background-color,scale] hover:bg-base-4 hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        {!bare && <div ref={setFactPlace} className={cn("panel-no-drag mr-3 flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-subtle empty:hidden", endClass, (customizing || editing) && "hidden")} />}
      </div>
      {/* While customizing, the layer below takes the mouse, so the keyboard doesn't get in either. */}
      <div ref={body} inert={customizing} className={cn("panel-no-drag relative min-h-0 flex-1", more && "card-more")}>
        {Body ? (
          <CardKind value={panel.type}>
            <Boundary instead={(_, retry) => <CardError error="This card stopped working." retry={retry} />}>
              <FactPlace value={bare ? null : factPlace}>
                <Body panel={panel} setConfig={setConfig} offerUndo={offerUndo} />
              </FactPlace>
            </Boundary>
          </CardKind>
        ) : (
          <div className="px-6 text-sm text-subtle">This card isn't available in this version.</div>
        )}
      </div>
      {customizing && (
        <>
          <div
            aria-hidden
            onDoubleClick={(e) => e.nativeEvent.offsetY < 44 && setEditing(true)}
            className="panel-drag absolute inset-0 z-10 cursor-grab active:cursor-grabbing"
          />
          {/* The keyboard has the same in the menu, and on the card with Shift and the arrows. */}
          <div aria-hidden className={cn("card-sizes panel-no-drag absolute left-1/2 z-20 flex -translate-x-1/2 rounded-lg bg-base-3 p-0.5 opacity-0 transition-opacity duration-150 group-hover/panel:opacity-100", width < 6 ? "bottom-4" : "top-2")}>
            {WIDTHS.filter((s) => s.w >= (def?.minW ?? 2)).map((s) => (
              <button key={s.w} tabIndex={-1} title={s.name} onClick={() => onWidth(s.w)} className={cn("press-fill h-7 min-w-7 rounded-md px-1.5 text-sm", pickClass(width === s.w))}>
                {s.short}
              </button>
            ))}
          </div>
        </>
      )}
      {sized && <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-fg px-3 py-1.5 text-sm font-medium text-bg">{sized.name}</div>}
    </div>
  );
}

// ---- Home ----

export default function Home() {
  const { me, setMe, chatOpen, commandOpen } = useApp();
  const [params, setParams] = useSearchParams();
  const [doc, setDoc] = useState<Boards>(() => toBoards((me && saver.current(me)) ?? buildWorkspace(me?.business_type, roleOf(me))));
  const [business, setBusiness] = useState<BusinessType>(me?.business_type ?? "other");
  const role = roleOf(me);
  useToday(); // the date at the top
  const [sheet, setSheet] = useState<"panels" | "board" | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const { width, containerRef } = useBoardWidth();
  const [customizing, setCustomizing] = useState(false);
  // The card that was just added or looked for, lit up for a moment.
  const [lit, setLit] = useState<string | null>(null);
  const removal = useSyncExternalStore(undo.subscribe, undo.latest);
  const board = activeBoard(doc);

  const docRef = useRef(doc);
  const meRef = useRef(me);
  meRef.current = me;

  const ownRev = useRef(me?.workspace?.rev);

  const handlers = useMemo(
    () => ({
      onSaved: (workspace: ReturnType<typeof toWorkspace>) => {
        ownRev.current = workspace.rev;
        setMe((now) => now && { ...now, workspace });
        setError(null);
      },
      onError: setError,
    }),
    [setMe],
  );

  const update = useCallback(
    (fn: (doc: Boards) => Boards) => {
      const next = fn(docRef.current);
      if (next === docRef.current) return;
      docRef.current = next;
      setDoc(next);
      if (meRef.current) saver.schedule(meRef.current, toWorkspace(next), handlers);
    },
    [handlers],
  );

  // Save the starting board the first time, and whatever a reload cut off. Save the rest on the way out.
  useEffect(() => {
    const owner = meRef.current;
    if (owner) {
      const left = saver.left(owner);
      saver.resume(owner, handlers);
      // Typed here, and another window saved first. It goes back into the boards that are there now.
      if (left) update((d) => sameContent(d, carriedOver(toWorkspace(d), left.ws, left.before)));
      if (!saver.current(owner)) saver.schedule(owner, toWorkspace(docRef.current), handlers);
    }
    return () => void saver.flush();
  }, [handlers, update]);
  useReconnect(() => void saver.flush());

  /** The boards as another window saved them, with what was typed here put back in. */
  async function loadLatest() {
    try {
      const before = saver.typedBefore(meRef.current!);
      let latest = await api.me();
      // Another view was opened there. This window goes on with its own.
      if (roleOf(latest) !== role) latest = { ...latest, ...(await api.updateMe({ role })) };
      const mine = toWorkspace(docRef.current);
      saver.forget(latest.id);
      const doc = latest.workspace ? carriedOver(latest.workspace, mine, before) : docRef.current;
      ownRev.current = latest.workspace?.rev;
      meRef.current = { ...latest, server: meRef.current?.server };
      setMe(meRef.current);
      steps.clear(); // it is about boards that are gone
      docRef.current = doc;
      setDoc(doc);
      saver.schedule(meRef.current, toWorkspace(doc), handlers);
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }

  // Saved by something other than this screen, such as "Fix with AI" adding a terminal. Without this,
  // the next change here would save the older boards over it.
  const rev = me?.workspace?.rev;
  useEffect(() => {
    const owner = meRef.current;
    if (!owner?.workspace || rev === ownRev.current || saver.pending(owner)) return;
    ownRev.current = rev;
    const had = new Set(docRef.current.boards.flatMap((b) => b.panels.map((p) => p.id)));
    const next = toBoards(owner.workspace);
    docRef.current = next;
    setDoc(next);
    if (activeBoard(next).panels.some((p) => !had.has(p.id))) containerRef.current?.closest("main")?.scrollTo({ top: 0, behavior: "smooth" });
  }, [rev]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const to = params.get("board");
    if (to) openBoard(to);
    if (params.get("add") === "1") openGallery();
    if (params.get("newboard") === "1") setSheet("board");
    if (params.size > 0) setParams({}, { replace: true });
  }, [params, setParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const types = useMemo(() => new Set(board.panels.map((p) => p.type)), [board.panels]);
  const inOrder = useMemo(() => {
    const at = new Map(readingOrder(board.layout).map((l, n) => [l.i, n]));
    return [...board.panels].sort((a, b) => (at.get(a.id) ?? 99) - (at.get(b.id) ?? 99));
  }, [board]);

  const minOf = useCallback((id: string) => PANEL_BY_TYPE[board.panels.find((p) => p.id === id)?.type ?? ""]?.minW ?? 2, [board.panels]);
  const lowOf = useCallback((id: string, w: number) => lowest(board.panels.find((p) => p.id === id)?.type ?? "", w), [board.panels]);
  const gallery = useRef<HTMLElement>(null);
  const hand = useArranging({ board: containerRef, layout: board.layout, min: minOf, low: lowOf, onDrop: (def, id, at) => add(def, id, at) });
  const { carried } = hand;

  const layout = useMemo(
    () =>
      (carried?.layout ?? board.layout).map((l) => {
        // The line between two cards is the left one's right edge, and the last card in a row has the one before it.
        const side = l.x + l.w < GRID_COLS || l.x === 0 ? "e" : "w";
        const fresh = l.i === carried?.id;
        return { ...l, minW: fresh ? 1 : minOf(l.i), minH: fresh ? 1 : lowOf(l.i, l.w), maxH: MAX_ROWS, resizeHandles: [side, "s", `s${side}`] as ResizeHandleAxis[] };
      }),
    [board.layout, carried?.layout, carried?.id, minOf, lowOf],
  );

  /** Brings a card into view, ready to type in when that is what it's for. */
  const showPanel = (id: string, type = "") =>
    window.setTimeout(() => {
      const el = document.getElementById(`panel-${id}`);
      const field = TYPE_FIRST.has(type) && !customizing ? el?.querySelector<HTMLElement>("input:not([type=checkbox]), textarea") : null;
      if (type) (field ?? el)?.focus({ preventScroll: true });
      setLit(id);
      // The board is still growing to fit it. Scrolling now would stop short.
      window.setTimeout(() => reveal(el), 220);
    }, 60);
  useEffect(() => {
    if (!lit) return;
    const t = window.setTimeout(() => setLit(null), 1400);
    return () => window.clearTimeout(t);
  }, [lit]);

  // ---- Panels ----

  function add(def: PanelDef, id = newPanelId(def.type), at?: Board["layout"]) {
    if (isFull(activeBoard(docRef.current))) return;
    note([id]);
    update((d) =>
      changeBoard(d, d.active, (b) => {
        const next = addPanel(b, { id, type: def.type, title: null, config: {} }, def);
        return at ? { ...next, layout: at } : next;
      }),
    );
    // The gallery stays open, for the next one.
    if (at) setLit(id);
    else showPanel(id);
  }

  function duplicate(panel: WorkspacePanel) {
    const id = newPanelId(panel.type);
    note([id]);
    update((d) =>
      changeBoard(d, d.active, (b) => {
        const next = duplicatePanel(b, panel.id, id);
        return next === b ? b : { ...next, layout: risen(next.layout) };
      }),
    );
    showPanel(id, panel.type);
  }

  const patchPanel = (id: string, fn: (p: WorkspacePanel) => WorkspacePanel) => {
    // A note typed just before its panel was removed still has to be in it when it comes back.
    if (!undo.changeRemoved(id, fn)) update((d) => changePanel(d, id, fn));
  };

  const setConfig = (id: string, patch: Config) => patchPanel(id, (p) => ({ ...p, config: { ...p.config, ...patch } }));

  // ---- Undo and redo for how the board is arranged ----

  const { past, future } = useSyncExternalStore(steps.subscribe, steps.now);
  const can = { undo: past.length > 0, redo: future.length > 0 };
  const removedAt = useRef(-Infinity);
  /** Remembers the board as it is, right before it changes. */
  const note = (added: string[] = [], offer?: number, before = activeBoard(docRef.current)) =>
    steps.set(history.record(steps.now(), { boardId: before.id, before, added, offer, at: performance.now() }));

  const arrange = (fn: (layout: Board["layout"]) => Board["layout"]) => {
    const before = activeBoard(docRef.current);
    const next = applyLayout(before, fn(before.layout));
    if (next === before) return false;
    note();
    update((d) => changeBoard(d, before.id, () => next));
    return true;
  };
  const size = (id: string, to: (l: Board["layout"][number]) => { w: number; h: number }) =>
    arrange((l) => {
      const card = l.find((c) => c.i === id);
      if (!card) return l;
      return stretched(l, id, to(card), minOf, lowOf, card.x > 0 && card.x + card.w === GRID_COLS);
    });
  const widen = (id: string, w: number) => size(id, (c) => ({ w, h: c.h }));
  const shift = (id: string, to: Direction) => {
    const done = canMove(board.layout, id, to) && arrange((l) => moved(l, id, to));
    say(done ? `Moved ${to}` : `Can't move ${to}`);
  };

  // A drag changes the board when it ends. What it looked like before is kept when it really changed.
  const held = useRef<Board | null>(null);
  const grab = (how: "move" | "size", id: string | undefined, cards: Layout, node?: HTMLElement) => {
    if (!id) return;
    held.current = activeBoard(docRef.current);
    hand.pickUp(how, id, cards, node);
  };
  function drop() {
    const before = held.current;
    held.current = null;
    hand.letGo();
    // The grid reports the new places right after this.
    window.setTimeout(() => {
      const now = activeBoard(docRef.current);
      if (before && now.id === before.id && !sameLayout(now.layout, before.layout)) note([], undefined, before);
    }, 0);
  }

  const usualOf = useCallback((id: string, w: number) => usual(board.panels.find((p) => p.id === id)?.type ?? "", w), [board.panels]);
  const tidy = () => arrange((l) => tidied(l, minOf, lowOf, usualOf));
  const untidy = useMemo(() => customizing && !sameLayout(tidied(board.layout, minOf, lowOf, usualOf), board.layout), [customizing, board.layout, minOf, lowOf, usualOf]);

  /** The keys for the card that has the focus, while customizing. */
  function onCardKey(e: React.KeyboardEvent, p: WorkspacePanel) {
    if (!customizing || e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const to = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[e.key] as Direction | undefined;
    if (e.key === "Backspace" || e.key === "Delete") {
      const at = inOrder.indexOf(p);
      const next = inOrder[at + 1] ?? inOrder[at - 1];
      e.preventDefault();
      remove(p);
      if (next) document.getElementById(`panel-${next.id}`)?.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.querySelector<HTMLElement>("[data-card-menu]")?.click();
    } else if (to) {
      e.preventDefault();
      const by = to === "right" || to === "down" ? 1 : -1;
      const sideways = to === "left" || to === "right";
      if (!e.shiftKey) shift(p.id, to);
      else {
        size(p.id, (c) => (sideways ? { w: nextStop(c.w, by, minOf(p.id)), h: c.h } : { w: c.w, h: Math.min(MAX_ROWS, Math.max(lowOf(p.id, c.w), c.h + by)) }));
        const w = activeBoard(docRef.current).layout.find((l) => l.i === p.id)?.w;
        say(sideways ? (WIDTHS.find((s) => s.w === w)?.name ?? "") : by > 0 ? "Taller" : "Shorter");
      }
      // Moving it in the list can drop the focus.
      window.setTimeout(() => {
        const el = document.getElementById(`panel-${p.id}`);
        el?.focus({ preventScroll: true });
        window.setTimeout(() => reveal(el), 220);
      }, 0);
    }
  }

  function onLayoutChange(boardId: string, next: Layout) {
    // With a card from the gallery over it, the grid shows a board that isn't there yet.
    if (carried || next.some((l) => !activeBoard(docRef.current).panels.some((p) => p.id === l.i))) return;
    update((d) => changeBoard(d, boardId, (b) => applyLayout(b, next)));
  }

  // ---- Removing, with a way back ----

  const forget = (panels: WorkspacePanel[]) => panels.forEach((p) => void terminals.dispose(p.id));

  function remove(panel: WorkspacePanel) {
    const before = activeBoard(docRef.current);
    if (!before.panels.some((p) => p.id === panel.id)) return;
    const at = performance.now();
    const offer = undo.offer(
      {
        label: `${panel.title || PANEL_BY_TYPE[panel.type]?.name || "Card"} removed`,
        panels: before.panels.filter((p) => p.id === panel.id),
        putBack: (d, panels) =>
          changeBoard(setActive(d, before.id), before.id, (b) => {
            // Cards moved or resized since then keep their new places.
            const since = steps.now().past.find((s) => s.boardId === before.id && s.at > at && s.offer !== offer);
            if (!since || sameLayout(since.before.layout, b.layout)) return putBackPanels(b, before, panels);
            const next = insertPanel(b, before, panels[0]);
            return { ...next, layout: risen(next.layout) };
          }),
      },
      forget,
      undo.LONG_UNDO_MS,
    );
    note([], offer);
    update((d) => changeBoard(d, before.id, (b) => ({ ...removePanel(b, panel.id), layout: without(b.layout, panel.id, minOf, lowOf) })));
  }

  function startOver() {
    const before = activeBoard(docRef.current);
    const { panels, layout } = keepTyped(before, buildWorkspace(business, role));
    const stay = new Set(before.panels.filter((p) => panels.includes(p)).map((p) => p.id));
    const added = new Set(panels.flatMap((p) => (stay.has(p.id) ? [] : [p.id])));
    const offer = undo.offer(
      {
        label: stay.size ? "Board reset. What you typed is still here" : "Board reset",
        panels: before.panels.filter((p) => !stay.has(p.id)),
        putBack: (d, old) =>
          changeBoard(setActive(d, before.id), before.id, (b) =>
            putBackPanels({ ...b, panels: b.panels.filter((p) => !added.has(p.id)), layout: b.layout.filter((l) => !added.has(l.i)) }, before, old),
          ),
      },
      forget,
      undo.LONG_UNDO_MS,
    );
    note([...added], offer);
    update((d) => changeBoard(d, before.id, (b) => ({ ...b, panels, layout })));
  }

  function removeWholeBoard(id: string) {
    const at = docRef.current.boards.findIndex((b) => b.id === id);
    const gone = docRef.current.boards[at];
    if (!gone || docRef.current.boards.length < 2) return;
    undo.offer({ label: `${gone.name} removed`, panels: gone.panels, putBack: (d, panels) => putBackBoard(d, { ...gone, panels }, at) }, forget, undo.LONG_UNDO_MS);
    update((d) => removeBoard(d, id));
  }

  function offerUndo(panelId: string, label: string, putBack: (config: Config) => Config) {
    const boardId = docRef.current.active;
    undo.offer({
      label,
      panels: [],
      putBack: (d) => changePanel(setActive(d, boardId), panelId, (p) => ({ ...p, config: { ...p.config, ...putBack(p.config) } })),
    });
  }

  /** Exactly what the toast names, whatever else has changed since. */
  function takeBack(id: number) {
    if (steps.now().past.at(-1)?.offer === id) return stepBack();
    const before = docRef.current.boards.flatMap((b) => b.panels);
    update((d) => undo.take(d, id) ?? d);
    const here = new Set(docRef.current.boards.flatMap((b) => b.panels.map((p) => p.id)));
    forget(before.filter((p) => !here.has(p.id)));
    steps.set(history.forget(steps.now(), id));
  }

  /** One step back, or forward again. */
  function step(from: "past" | "future") {
    const last = steps.now()[from].at(-1);
    if (!last) return;
    const now = docRef.current.boards.find((b) => b.id === last.boardId);
    const { past, future } = steps.now();
    const rest = from === "past" ? { past: past.slice(0, -1), future } : { past, future: future.slice(0, -1) };
    if (!now) return steps.set(rest); // its board is gone
    const next = history.restored(now, last, undo.withdraw(last.offer));
    const back = history.opposite(now, next, performance.now());
    const gone = now.panels.filter((p) => !next.panels.some((n) => n.id === p.id));
    // A program in one of them runs on for a while, in case this is redone.
    if (gone.length) back.offer = undo.offer({ label: "", panels: gone, putBack: (d) => d, quiet: true }, forget, undo.LONG_UNDO_MS);
    update((d) => changeBoard(setActive(d, now.id), now.id, () => next));
    steps.set(from === "past" ? { ...rest, future: [...future, back] } : { ...rest, past: [...past, back] });
  }
  const stepBack = () => step("past");

  /** Z: the newest change, whether that was to the board or to a list in a card. */
  function undoLast() {
    const last = steps.now().past.at(-1);
    const removal = undo.latest();
    if (last && (!removal || removal.id === last.offer || last.at > removal.at)) return stepBack();
    if (removal) takeBack(removal.id);
  }

  const quiet = !chatOpen && !commandOpen;
  useKeys({ z: undoLast, Escape: () => (sheet ? closeSheet() : setCustomizing(false)) }, quiet);
  const undoRef = useRef(undoLast);
  undoRef.current = undoLast;
  const redoRef = useRef(() => step("future"));
  redoRef.current = () => step("future");
  useEffect(() => {
    if (!quiet) return;
    const onKey = (e: KeyboardEvent) => {
      const z = e.key.toLowerCase() === "z";
      const redo = (z && e.shiftKey) || (e.ctrlKey && e.key.toLowerCase() === "y");
      if (e.altKey || isTyping(e.target) || (!e.metaKey && !e.ctrlKey && !isShortcut(e.key)) || !(redo || (z && (e.metaKey || e.ctrlKey)))) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // or a plain Shift and Z would also be the Z above
      (redo ? redoRef : undoRef).current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [quiet]);

  // The grips are for the mouse. On the keyboard a card has its own keys, and the same sizes in its menu.
  useEffect(() => {
    containerRef.current?.querySelectorAll<HTMLElement>(".react-resizable-handle").forEach((grip) => {
      grip.tabIndex = -1;
      grip.ariaHidden = "true";
    });
  }, [layout, width, containerRef]);

  // ---- Boards ----

  function openBoard(id: string) {
    if (docRef.current.active === id) return;
    update((d) => setActive(d, id));
    containerRef.current?.closest("main")?.scrollTo({ top: 0 });
  }

  function createBoard(name: string, from: BusinessType | null) {
    if (docRef.current.boards.length >= MAX_BOARDS) return setError(new Error(`${MAX_BOARDS} boards is the most. Remove one first.`));
    update((d) => addBoard(d, name, from ? buildWorkspace(from) : { panels: [], layout: [] }));
    setSheet(null);
    window.setTimeout(() => document.getElementById(`tab-${docRef.current.active}`)?.focus(), 0);
  }

  async function changeBusiness(b: BusinessType) {
    setBusiness(b);
    try {
      const { business_type } = await api.updateMe({ business_type: b });
      setMe((now) => now && { ...now, business_type });
    } catch (e) {
      setError(e as Error);
    }
  }

  const several = doc.boards.length > 1;
  // Drawn again by useToday above when the day changes.
  const date = longDay(new Date());
  // Closing Add card or New board gives the focus back to what opened it.
  const opener = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // Opened from outside Customize, the gallery closes back to there.
  const visiting = useRef(false);
  function openGallery() {
    visiting.current ||= !customizing;
    setCustomizing(true);
    setSheet("panels");
  }
  function closeSheet() {
    setSheet(null);
    if (visiting.current) setCustomizing(false);
    visiting.current = false;
    (opener.current?.isConnected ? opener.current : addButton.current)?.focus();
    // The bar it is in lets go of the top of the window, and may be out of sight.
    window.setTimeout(() => reveal(document.activeElement as HTMLElement | null), 0);
  }
  function toggle(which: "panels" | "board") {
    if (sheet === which) return closeSheet();
    opener.current = document.activeElement as HTMLElement | null;
    if (which === "panels") openGallery();
    else setSheet(which);
  }

  return (
    <div className={cn("flex min-h-full flex-col px-8", customizing && "customizing")}>
      <PageBar
        title={customizing ? "Customize" : "Home"}
        showTitle={customizing && !several}
        className={customizing ? "sticky top-0 z-20 bg-base" : undefined}
        left={
          several ? (
            <BoardBar
              doc={doc}
              onOpen={openBoard}
              onRename={(id, name) => name && update((d) => changeBoard(d, id, (b) => (b.name === name ? b : { ...b, name })))}
              onMove={(id, by) => update((d) => moveBoard(d, id, by))}
              onRemove={removeWholeBoard}
              onNew={() => toggle("board")}
            />
          ) : (
            !customizing && <span className="text-sm font-medium text-fg">{date}</span>
          )
        }
        status={several && !customizing && date}
        actions={
          <>
            {customizing && (
              <>
                <IconButton label="Undo" title={`Undo (${modKey}Z)`} onClick={undoLast} disabled={!can.undo && !removal}>
                  <Undo2 className="h-4 w-4" />
                </IconButton>
                <IconButton label="Redo" title={`Redo (⇧${modKey}Z)`} onClick={() => step("future")} disabled={!can.redo} className="mr-2">
                  <Redo2 className="h-4 w-4" />
                </IconButton>
                <Button size="sm" variant="ghost" onClick={tidy} disabled={!untidy} title="Close the gaps, and give tall cards their usual height">
                  Tidy up
                </Button>
                <Button size="sm" variant="ghost" onClick={startOver} title="Back to the suggested cards. Cards you typed in stay">
                  Reset
                </Button>
                <Button size="sm" variant="ghost" onClick={() => toggle("board")} aria-expanded={sheet === "board"}>
                  New board
                </Button>
              </>
            )}
            <Button size="sm" ref={addButton} variant={customizing ? "secondary" : "ghost"} onClick={() => toggle("panels")} aria-expanded={sheet === "panels"}>
              <Plus className="h-4 w-4" /> Add card
            </Button>
            <Button
              size="sm"
              variant={customizing ? "primary" : "ghost"}
              // As wide either way, so Add card stays under the pointer.
              className="min-w-[6.75rem]"
              aria-pressed={customizing}
              onClick={() => {
                setCustomizing(!customizing);
                visiting.current = false;
                setSheet(null);
              }}
            >
              {customizing ? "Done" : <><SlidersHorizontal className="h-4 w-4" /> Customize</>}
            </Button>
          </>
        }
      />
      {sheet === "board" && <NewBoard onCreate={createBoard} onClose={closeSheet} />}
      {/* Offline changes are kept and saved later, and the top bar already says so. */}
      <ErrorNote error={isOffline(error) ? null : error} action={error instanceof ApiError && error.status === 409 ? { label: "Load the latest", run: () => void loadLatest() } : undefined} className="mb-3" />

      <div ref={containerRef} id="board" className="select-none" {...(several && { role: "tabpanel", "aria-labelledby": `tab-${board.id}` })}>
        {board.panels.length === 0 && !carried?.layout && (
          <div className="flex h-60 w-full flex-col items-center justify-center gap-4 rounded-2xl bg-base-2 text-subtle">
            <LayoutGrid className="h-5 w-5" />
            <div className="flex gap-2">
              <Button onClick={() => sheet !== "panels" && toggle("panels")}>Add a card</Button>
              <Button variant="ghost" onClick={startOver}>
                Use the suggested cards
              </Button>
            </div>
          </div>
        )}
        {width > 0 && (board.panels.length > 0 || carried?.layout) && (
          <OnBoard value={types}>
          <ReactGridLayout
            key={board.id}
            width={width}
            layout={layout}
            gridConfig={GRID}
            dragConfig={DRAG}
            resizeConfig={RESIZE}
            compactor={hand.compactor}
            constraints={hand.constraints}
            onDragStart={(cards, item) => grab("move", item?.i, cards)}
            onDragStop={drop}
            onResizeStart={(cards, item, _new, _slot, _e, node) => grab("size", item?.i, cards, node ?? undefined)}
            onResize={(_cards, item) => item && hand.onSizing(item.i)}
            onResizeStop={drop}
            onLayoutChange={(next) => onLayoutChange(board.id, next)}
          >
            {/* In the order they are seen, so Tab and a screen reader follow the screen. */}
            {inOrder.map((p) => (
              <div
                key={p.id}
                id={`panel-${p.id}`}
                data-lit={lit === p.id || undefined}
                {...(customizing ? { tabIndex: 0, role: "group", "aria-label": `${p.title || PANEL_BY_TYPE[p.type]?.name || "Card"}. Arrows move it, Shift and arrows size it.` } : { tabIndex: -1 })}
                onKeyDown={(e) => onCardKey(e, p)}
                style={{ scrollMarginTop: 56, scrollMarginBottom: sheet === "panels" ? `calc(${GALLERY_HEIGHT} + 2rem)` : 80 }}
                className={cn("rounded-2xl", !customizing && "outline-none")}
              >
                <PanelFrame
                  panel={p}
                  width={board.layout.find((l) => l.i === p.id)?.w ?? 4}
                  customizing={customizing}
                  onWidth={(w) => widen(p.id, w)}
                  canMove={(to) => canMove(board.layout, p.id, to)}
                  onMove={(to) => shift(p.id, to)}
                  onLook={() => note()}
                  sizing={hand.sizing?.id === p.id ? hand.sizing.w : undefined}
                  // The next card moves up, and its × is under the pointer. A second press so soon was meant for the first.
                  onRemove={() => {
                    if (performance.now() - removedAt.current < 400) return;
                    removedAt.current = performance.now();
                    remove(p);
                  }}
                  onDuplicate={PANEL_BY_TYPE[p.type]?.multiple && !isFull(board) ? () => duplicate(p) : undefined}
                  onRename={(title) => patchPanel(p.id, (now) => ({ ...now, title: title || null }))}
                  setConfig={(patch) => setConfig(p.id, patch)}
                  offerUndo={(label, putBack) => offerUndo(p.id, label, putBack)}
                />
              </div>
            ))}
            {carried?.layout && (
              <div key={carried.id} className="flex items-center justify-center gap-2 rounded-2xl bg-base-4 text-sm font-medium text-muted">
                <carried.def.icon className="h-4 w-4" /> {carried.def.name}
              </div>
            )}
          </ReactGridLayout>
          </OnBoard>
        )}
      </div>

      <div className={sheet === "panels" ? "h-8 shrink-0" : "h-20 shrink-0"} />
      <AnimatePresence>
        {sheet === "panels" && (
          <CardGallery
            ref={gallery}
            board={board}
            business={business}
            role={role}
            onBusiness={(b) => void changeBusiness(b)}
            onAdd={(def) => !hand.wasDragged() && add(def)}
            onShow={(def) => {
              const there = board.panels.find((p) => p.type === def.type);
              if (there) showPanel(there.id);
            }}
            onCarry={(def, e) => hand.carry(def, newPanelId(def.type), e, () => gallery.current?.getBoundingClientRect().top ?? window.innerHeight)}
            onClose={closeSheet}
          />
        )}
      </AnimatePresence>
      {/* The card in the hand, on its way to the board. */}
      {carried && (
        <div aria-hidden style={{ left: carried.x, top: carried.y }} className="pointer-events-none fixed z-50 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-xl bg-fg px-4 py-2.5 text-sm font-medium text-bg shadow-[0_18px_40px_-10px_rgb(0_0_0/0.6)]">
          <carried.def.icon className="h-4 w-4" /> {carried.def.name}
        </div>
      )}

      <UndoToast
        label={removal?.label ?? null}
        onUndo={() => removal && takeBack(removal.id)}
        z={!removal || !steps.now().past.some((s) => s.at > removal.at && s.offer !== removal.id)}
        className={sheet === "panels" ? "bottom-[calc(min(46vh,340px)+1rem)] z-30" : undefined}
      />
    </div>
  );
}
