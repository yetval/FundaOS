import { AnimatePresence, motion } from "framer-motion";
import { Check, LayoutGrid, Plus, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, cardTitle, ErrorNote, fieldClass } from "../components/ui";
import UndoToast from "../components/UndoToast";
import { api, isOffline, type BusinessType, type Role, type WorkspacePanel } from "../lib/api";
import { useApp } from "../lib/app";
import { isTyping, useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import { cn } from "../lib/utils";
import CardMenu from "../workspace/CardMenu";
import { canMove, moved, readingOrder, resized, tidied, type Direction } from "../workspace/arrange";
import { CardKind, OnBoard } from "../workspace/onBoard";
import { tintOf, titleHidden } from "../workspace/look";
import { useMoreBelow } from "../workspace/useMoreBelow";
import { BoardBar, NewBoard } from "../workspace/BoardBar";
import {
  MAX_BOARDS,
  MAX_PANELS,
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
import {
  BUSINESS_TYPES,
  GRID_COLS,
  PANEL_BY_TYPE,
  PANELS,
  buildWorkspace,
  newPanelId,
  suggestedPanels,
  type PanelDef,
} from "../workspace/catalog";
import {
  AskPanel,
  GithubPanel,
  InboxPanel,
  MeetingsPanel,
  InvestorsPanel,
  MetricsPanel,
  RunwayPanel,
  SystemsPanel,
} from "../workspace/panels/DataPanels";
import { AiUsagePanel, IssuesPanel, LeadsPanel, RaisePanel } from "../workspace/panels/RolePanels";
import { BriefPanel } from "../workspace/panels/BriefPanel";
import { LinksPanel } from "../workspace/panels/LinksPanel";
import { NotesPanel } from "../workspace/panels/NotesPanel";
import { NumbersPanel } from "../workspace/panels/NumbersPanel";
import { TerminalPanel } from "../workspace/panels/TerminalPanel";
import { TodoPanel } from "../workspace/panels/TodoPanel";
import type { PanelProps } from "../workspace/panels/types";
import { roleOf } from "../workspace/roles";
import { saver } from "../workspace/saver";
import * as terminals from "../workspace/terminals";
import * as undo from "../workspace/undo";

const COMPONENTS: Record<string, ComponentType<PanelProps>> = {
  brief: BriefPanel,
  metrics: MetricsPanel,
  runway: RunwayPanel,
  inbox: InboxPanel,
  meetings: MeetingsPanel,
  systems: SystemsPanel,
  github: GithubPanel,
  investors: InvestorsPanel,
  ask: AskPanel,
  raise: RaisePanel,
  leads: LeadsPanel,
  issues: IssuesPanel,
  ai_usage: AiUsagePanel,
  todo: TodoPanel,
  numbers: NumbersPanel,
  notes: NotesPanel,
  links: LinksPanel,
  terminal: TerminalPanel,
};

const sameLayout = (a: Board["layout"], b: Board["layout"]) => {
  const spots = new Map(a.map((l) => [l.i, l]));
  return b.every((l) => {
    const was = spots.get(l.i);
    return !was || (was.x === l.x && was.y === l.y && was.w === l.w && was.h === l.h);
  });
};

const TYPE_FIRST = new Set(["todo", "numbers", "notes", "ask"]);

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

  return (
    <div ref={frame} data-tint={tintOf(panel)} className="card group/panel relative flex h-full flex-col overflow-hidden rounded-2xl">
      {/* The whole card moves while customizing. Otherwise its top does. */}
      <div className={cn("panel-drag flex shrink-0 cursor-grab items-center gap-2 pl-6 pr-3 active:cursor-grabbing", bare ? "h-6" : "h-13 pt-1")}>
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
              if (e.key !== "Enter" && e.key !== "Escape") return;
              cancelled.current = e.key === "Escape";
              e.currentTarget.blur();
              doneByKey();
            }}
            className="panel-no-drag relative z-20 -ml-2 min-w-0 flex-1 rounded-md border border-edge bg-transparent px-2 py-0.5 text-sm text-fg"
          />
        ) : (
          <h2 onDoubleClick={() => setEditing(true)} className={cn("min-w-0 flex-1 truncate", cardTitle, bare && "sr-only")}>
            {title}
          </h2>
        )}
        <div className={cn("panel-no-drag z-20", bare ? "absolute right-3 top-3" : "relative")}>{menu}</div>
      </div>
      {/* While customizing, the layer below takes the mouse, so the keyboard doesn't get in either. */}
      <div ref={body} inert={customizing} className={cn("panel-no-drag relative min-h-0 flex-1", more && "card-more")}>
        {Body ? <CardKind value={panel.type}><Body panel={panel} setConfig={setConfig} offerUndo={offerUndo} /></CardKind> : <div className="px-6 text-sm text-subtle">This card isn't available in this version.</div>}
      </div>
      {customizing && <div aria-hidden className="panel-drag absolute inset-0 z-10 cursor-grab active:cursor-grabbing" />}
    </div>
  );
}

// ---- Panel library (inline, above the board) ----

function PanelLibrary({
  board,
  business,
  role,
  onBusiness,
  onAdd,
  onReset,
  onClose,
}: {
  board: Board;
  business: BusinessType;
  role: Role;
  onBusiness: (b: BusinessType) => void;
  onAdd: (def: PanelDef) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const full = isFull(board);
  const present = new Set(board.panels.map((p) => p.type));
  const suggestedTypes = suggestedPanels(business, role);
  const isAdded = (d: PanelDef) => !d.multiple && present.has(d.type);
  // What can be added comes first, suggestions before the rest.
  const rank = (d: PanelDef) => (isAdded(d) ? 2 : suggestedTypes.has(d.type) ? 0 : 1);
  const ordered = [...PANELS].sort((x, y) => rank(x) - rank(y));

  return (
    <motion.section
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="overflow-hidden"
      aria-label="Add a card"
    >
      <div className="mb-8 rounded-2xl bg-base-2 p-2">
        <div className="flex flex-wrap items-center gap-3 px-4 pb-2 pt-3">
          <h2 className="text-sm font-semibold text-fg">Add a card</h2>
          <label className="ml-2 flex items-center gap-2 text-sm text-subtle">
            Suggestions for
            <select
              value={business}
              onKeyDown={(e) => e.key === "Escape" && onClose()}
              onChange={(e) => onBusiness(e.target.value as BusinessType)}
              className={cn(fieldClass, "w-auto py-1 pl-2")}
            >
              {BUSINESS_TYPES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-2">
            {full && <span className="text-sm text-muted">This board has {MAX_PANELS} cards, the most it can hold.</span>}
            <Button variant="ghost" onClick={onReset} title="Swaps every card on this board for the suggested ones. You can undo it.">
              Replace all cards
            </Button>
            <button onClick={onClose} title="Close" aria-label="Close" className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <ul className="grid grid-cols-2 gap-1 xl:grid-cols-3">
          {ordered.map((d) => {
            const Icon = d.icon;
            const added = isAdded(d);
            const suggested = suggestedTypes.has(d.type);
            return (
              <li key={d.type}>
                <button
                  onClick={() => onAdd(d)}
                  disabled={added || full}
                  className="group flex h-full w-full items-start gap-3 rounded-xl px-4 py-3 text-left transition-colors duration-150 hover:bg-base-3 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-fg">
                      {d.name}
                      {suggested && !added && <span className="text-2xs font-normal text-subtle">Suggested</span>}
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-subtle">{d.description}</span>
                  </span>
                  <span className="mt-0.5 shrink-0 text-xs text-subtle group-enabled:group-hover:text-fg">
                    {added ? (
                      <span className="flex items-center gap-1">
                        <Check className="h-3.5 w-3.5" /> On board
                      </span>
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </motion.section>
  );
}

// ---- Home ----

export default function Home() {
  const { me, setMe, chatOpen, commandOpen } = useApp();
  const [params, setParams] = useSearchParams();
  const [doc, setDoc] = useState<Boards>(() => toBoards((me && saver.current(me)) ?? buildWorkspace(me?.business_type, roleOf(me))));
  const [business, setBusiness] = useState<BusinessType>(me?.business_type ?? "other");
  const role = roleOf(me);
  const [sheet, setSheet] = useState<"panels" | "board" | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const { width, containerRef, mounted } = useContainerWidth();
  const [customizing, setCustomizing] = useState(false);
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
      saver.resume(owner, handlers);
      if (!saver.current(owner)) saver.schedule(owner, toWorkspace(docRef.current), handlers);
    }
    return () => void saver.flush();
  }, [handlers]);
  useReconnect(() => void saver.flush());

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
    if (params.get("add") === "1") setSheet("panels");
    if (params.get("newboard") === "1") setSheet("board");
    if (params.size > 0) setParams({}, { replace: true });
  }, [params, setParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const types = useMemo(() => new Set(board.panels.map((p) => p.type)), [board.panels]);
  const inOrder = useMemo(() => {
    const at = new Map(readingOrder(board.layout).map((l, n) => [l.i, n]));
    return [...board.panels].sort((a, b) => (at.get(a.id) ?? 99) - (at.get(b.id) ?? 99));
  }, [board]);

  const layout = useMemo(
    () =>
      board.layout.map((l) => {
        const def = PANEL_BY_TYPE[board.panels.find((p) => p.id === l.i)?.type ?? ""];
        return { ...l, minW: def?.minW ?? 2, minH: def?.minH ?? 2 };
      }),
    [board],
  );

  /** Brings a new panel into view, ready to type in when that is what it's for. */
  const showPanel = (id: string, type = "") =>
    window.setTimeout(() => {
      const el = document.getElementById(`panel-${id}`);
      const field = TYPE_FIRST.has(type) && !customizing ? el?.querySelector<HTMLElement>("input:not([type=checkbox]), textarea") : null;
      if (type) (field ?? el)?.focus({ preventScroll: true });
      // The board is still growing to fit it. Scrolling now would stop short.
      if (type) window.setTimeout(() => el?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 200);
    }, 150);

  // ---- Panels ----

  function add(def: PanelDef) {
    const id = newPanelId(def.type);
    update((d) => changeBoard(d, d.active, (b) => addPanel(b, { id, type: def.type, title: null, config: {} }, def)));
    // The list stays open, for the next one. What was added gets its tick there.
    showPanel(id);
  }

  function duplicate(panel: WorkspacePanel) {
    const id = newPanelId(panel.type);
    update((d) => changeBoard(d, d.active, (b) => duplicatePanel(b, panel.id, id)));
    showPanel(id, panel.type);
  }

  const patchPanel = (id: string, fn: (p: WorkspacePanel) => WorkspacePanel) => {
    // A note typed just before its panel was removed still has to be in it when it comes back.
    if (!undo.changeRemoved(id, fn)) update((d) => changePanel(d, id, fn));
  };

  const setConfig = (id: string, patch: Config) => patchPanel(id, (p) => ({ ...p, config: { ...p.config, ...patch } }));

  // ---- Taking back a change to how the board looks: a move, a size, a color or a name ----

  type Looks = { boardId: string; at: number; layout: Board["layout"]; looks: Map<string, { title?: string | null; tint: unknown; bare: unknown }> };
  const history = useRef<Looks[]>([]);
  const looksNow = (): Looks => {
    const b = activeBoard(docRef.current);
    return { boardId: b.id, at: performance.now(), layout: b.layout, looks: new Map(b.panels.map((p) => [p.id, { title: p.title, tint: p.config.tint, bare: p.config.bare }])) };
  };
  const remember = (before = looksNow()) => void (history.current = [...history.current.slice(-29), { ...before, at: performance.now() }]);

  const minOf = (id: string) => PANEL_BY_TYPE[board.panels.find((p) => p.id === id)?.type ?? ""]?.minW ?? 2;
  const arrange = (fn: (layout: Board["layout"]) => Board["layout"]) => update((d) => changeBoard(d, d.active, (b) => applyLayout(b, fn(b.layout))));
  function widen(id: string, w: number) {
    remember();
    arrange((l) => resized(l, id, w, minOf));
  }
  function shift(id: string, to: Direction) {
    if (!canMove(board.layout, id, to, minOf)) return;
    remember();
    arrange((l) => moved(l, id, to, minOf));
  }

  // Dragging changes the board as it goes. What it looked like before is kept when it really changed.
  const held = useRef<Looks | null>(null);
  const grab = () => void (held.current = looksNow());
  function drop() {
    const before = held.current;
    held.current = null;
    // The grid reports the new places right after this.
    window.setTimeout(() => {
      const now = activeBoard(docRef.current);
      if (before && now.id === before.boardId && now.layout !== before.layout) remember(before);
    }, 0);
  }

  /** Closes every gap, with a way back to how it was. */
  function tidy() {
    const { id, layout: before } = activeBoard(docRef.current);
    undo.offer({ label: "Cards tidied up", panels: [], putBack: (d) => changeBoard(setActive(d, id), id, (b) => applyLayout(b, before)) });
    update((d) => changeBoard(d, id, (b) => applyLayout(b, tidied(b.layout, minOf))));
  }

  function onLayoutChange(boardId: string, next: Layout) {
    update((d) => changeBoard(d, boardId, (b) => applyLayout(b, next)));
  }

  // ---- Removing, with a way back ----

  const forget = (panels: WorkspacePanel[]) => panels.forEach((p) => void terminals.dispose(p.id));

  function remove(panel: WorkspacePanel) {
    const before = activeBoard(docRef.current);
    if (!before.panels.some((p) => p.id === panel.id)) return;
    const at = performance.now();
    undo.offer(
      {
        label: `${panel.title || PANEL_BY_TYPE[panel.type]?.name || "Card"} removed`,
        panels: before.panels.filter((p) => p.id === panel.id),
        putBack: (d, panels) =>
          changeBoard(setActive(d, before.id), before.id, (b) => {
            // Cards moved or resized since then keep their new places.
            const since = history.current.find((l) => l.boardId === before.id && l.at > at);
            return since && !sameLayout(since.layout, b.layout) ? insertPanel(b, before, panels[0]) : putBackPanels(b, before, panels);
          }),
      },
      forget,
      undo.LONG_UNDO_MS,
    );
    update((d) => changeBoard(d, before.id, (b) => removePanel(b, panel.id)));
  }

  function startOver() {
    const before = activeBoard(docRef.current);
    const { panels, layout: fresh } = buildWorkspace(business, role);
    const added = new Set(panels.map((p) => p.id));
    undo.offer(
      {
        label: "Board replaced",
        panels: before.panels,
        putBack: (d, old) =>
          changeBoard(setActive(d, before.id), before.id, (b) =>
            putBackPanels({ ...b, panels: b.panels.filter((p) => !added.has(p.id)), layout: b.layout.filter((l) => !added.has(l.i)) }, before, old),
          ),
      },
      forget,
      undo.LONG_UNDO_MS,
    );
    update((d) => changeBoard(d, before.id, (b) => ({ ...b, panels, layout: fresh })));
    closeSheet();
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
    const before = docRef.current.boards.flatMap((b) => b.panels);
    update((d) => undo.take(d, id) ?? d);
    const here = new Set(docRef.current.boards.flatMap((b) => b.panels.map((p) => p.id)));
    forget(before.filter((p) => !here.has(p.id)));
  }

  /** Z: the newest change, whether that was a removal or how a card looks. */
  function undoLast() {
    const last = history.current[history.current.length - 1];
    const removal = undo.latest();
    if (last && (!removal || last.at > removal.at)) {
      history.current = history.current.slice(0, -1);
      update((d) =>
        changeBoard(setActive(d, last.boardId), last.boardId, (b) => ({
          ...applyLayout(b, last.layout),
          panels: b.panels.map((p) => {
            const was = last.looks.get(p.id);
            return was ? { ...p, title: was.title, config: { ...p.config, tint: was.tint, bare: was.bare } } : p;
          }),
        })),
      );
      return;
    }
    if (removal) takeBack(removal.id);
  }

  const quiet = !chatOpen && !commandOpen;
  useKeys({ z: undoLast, Escape: () => (sheet ? closeSheet() : setCustomizing(false)) }, quiet);
  const undoRef = useRef(undoLast);
  undoRef.current = undoLast;
  useEffect(() => {
    if (!quiet) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || isTyping(e.target)) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quiet]);

  // Outside Customize, the three grips on each card are only for the mouse. In it, each says which card it is on.
  useEffect(() => {
    for (const p of board.panels) {
      const title = p.title || PANEL_BY_TYPE[p.type]?.name || "card";
      document.querySelectorAll<HTMLElement>(`#panel-${CSS.escape(p.id)} > .react-resizable-handle`).forEach((grip) => {
        const side = grip.classList.contains("react-resizable-handle-se") ? "corner" : grip.classList.contains("react-resizable-handle-e") ? "right edge" : "bottom edge";
        grip.tabIndex = customizing ? 0 : -1;
        grip.ariaHidden = customizing ? null : "true";
        grip.setAttribute("aria-label", `Resize ${title}, ${side}`);
      });
    }
  }, [customizing, board.panels, mounted]);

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
  // Closing Add card or New board gives the focus back to what opened it.
  const opener = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  function closeSheet() {
    setSheet(null);
    (opener.current?.isConnected ? opener.current : addButton.current)?.focus();
  }
  function toggle(which: "panels" | "board") {
    if (sheet === which) return closeSheet();
    opener.current = document.activeElement as HTMLElement | null;
    setSheet(which);
  }

  return (
    <div className={cn("px-8 pb-20 pt-5", customizing && "customizing")}>
      <div className="mb-4 flex min-h-9 items-center justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-base font-medium text-fg">{customizing ? "Customize" : new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</h1>
          {customizing && <p className="text-sm text-subtle">Drag a card, or pull its edge. The dots have color and more. Z undoes.</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {customizing && (
            <>
              <Button variant="ghost" onClick={tidy}>
                Tidy up
              </Button>
              <Button variant="ghost" onClick={() => toggle("board")} aria-expanded={sheet === "board"}>
                New board
              </Button>
            </>
          )}
          <Button ref={addButton} variant={customizing ? "secondary" : "ghost"} onClick={() => toggle("panels")} aria-expanded={sheet === "panels"}>
            <Plus className="h-4 w-4" /> Add card
          </Button>
          <Button
            variant={customizing ? "primary" : "ghost"}
            aria-pressed={customizing}
            onClick={() => {
              setCustomizing(!customizing);
              setSheet(null);
            }}
          >
            {customizing ? "Done" : <><SlidersHorizontal className="h-4 w-4" /> Customize</>}
          </Button>
        </div>
      </div>
      {several && (
        <BoardBar
          doc={doc}
          onOpen={openBoard}
          onRename={(id, name) => name && update((d) => changeBoard(d, id, (b) => (b.name === name ? b : { ...b, name })))}
          onMove={(id, by) => update((d) => moveBoard(d, id, by))}
          onRemove={removeWholeBoard}
          onNew={() => toggle("board")}
        />
      )}
      {sheet === "board" && <NewBoard onCreate={createBoard} onClose={closeSheet} />}
      <AnimatePresence initial={false}>
        {sheet === "panels" && (
          <PanelLibrary
            board={board}
            business={business}
            role={role}
            onBusiness={(b) => void changeBusiness(b)}
            onAdd={add}
            onReset={startOver}
            onClose={closeSheet}
          />
        )}
      </AnimatePresence>
      {/* Offline changes are kept and saved later, and the top bar already says so. */}
      <ErrorNote error={isOffline(error) ? null : error} className="mb-3" />

      <div ref={containerRef} id="board" className="select-none" {...(several && { role: "tabpanel", "aria-labelledby": `tab-${board.id}` })}>
        {board.panels.length === 0 && (
          <button
            onClick={() => toggle("panels")}
            className="flex h-60 w-full flex-col items-center justify-center gap-2 rounded-2xl bg-base-2 text-sm text-subtle transition-colors duration-150 hover:text-fg"
          >
            <LayoutGrid className="h-5 w-5" />
            This board is empty. Add the cards you check every day, like to-dos, your numbers or your inbox.
          </button>
        )}
        {mounted && board.panels.length > 0 && (
          <OnBoard value={types}>
          <ReactGridLayout
            key={board.id}
            width={width}
            layout={layout}
            gridConfig={{ cols: GRID_COLS, rowHeight: 36, margin: [16, 16], containerPadding: [0, 0] }}
            dragConfig={{ enabled: true, handle: ".panel-drag", cancel: ".panel-no-drag", enableUserSelectHack: false }}
            resizeConfig={{ enabled: true, handles: ["e", "s", "se"], enableUserSelectHack: false }}
            compactor={verticalCompactor}
            onDragStart={grab}
            onDragStop={drop}
            onResizeStart={grab}
            onResizeStop={drop}
            onLayoutChange={(next) => onLayoutChange(board.id, next)}
          >
            {/* In the order they are seen, so Tab and a screen reader follow the screen. */}
            {inOrder.map((p) => (
              <div key={p.id} id={`panel-${p.id}`} tabIndex={-1} className="scroll-mb-20 outline-none">
                <PanelFrame
                  panel={p}
                  width={board.layout.find((l) => l.i === p.id)?.w ?? 4}
                  customizing={customizing}
                  onWidth={(w) => widen(p.id, w)}
                  canMove={(to) => canMove(board.layout, p.id, to, minOf)}
                  onMove={(to) => shift(p.id, to)}
                  onLook={() => remember()}
                  onRemove={() => remove(p)}
                  onDuplicate={PANEL_BY_TYPE[p.type]?.multiple && !isFull(board) ? () => duplicate(p) : undefined}
                  onRename={(title) => patchPanel(p.id, (now) => ({ ...now, title: title || null }))}
                  setConfig={(patch) => setConfig(p.id, patch)}
                  offerUndo={(label, putBack) => offerUndo(p.id, label, putBack)}
                />
              </div>
            ))}
          </ReactGridLayout>
          </OnBoard>
        )}
      </div>

      <UndoToast label={removal?.label ?? null} onUndo={() => removal && takeBack(removal.id)} z={!removal || !(history.current[history.current.length - 1]?.at > removal.at)} />
    </div>
  );
}
