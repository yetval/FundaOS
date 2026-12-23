import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, Copy, LayoutGrid, PanelsTopLeft, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Kbd } from "../components/ui";
import { api, isOffline, type BusinessType, type WorkspacePanel } from "../lib/api";
import { useApp } from "../lib/app";
import { useKeys } from "../lib/keys";
import { useReconnect } from "../lib/online";
import { greeting } from "../lib/utils";
import { BoardBar, NewBoard } from "../workspace/BoardBar";
import {
  MAX_PANELS,
  activeBoard,
  addBoard,
  addPanel,
  applyLayout,
  changeBoard,
  changePanel,
  duplicatePanel,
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
  BUSINESS_BY_ID,
  BUSINESS_TYPES,
  GRID_COLS,
  PANEL_BY_TYPE,
  PANELS,
  buildWorkspace,
  newPanelId,
  type PanelDef,
} from "../workspace/catalog";
import {
  AskPanel,
  BriefPanel,
  GithubPanel,
  InboxPanel,
  MeetingsPanel,
  InvestorsPanel,
  MetricsPanel,
  RunwayPanel,
  SystemsPanel,
} from "../workspace/panels/DataPanels";
import { LinksPanel } from "../workspace/panels/LinksPanel";
import { NotesPanel } from "../workspace/panels/NotesPanel";
import { NumbersPanel } from "../workspace/panels/NumbersPanel";
import { TerminalPanel } from "../workspace/panels/TerminalPanel";
import { TodoPanel } from "../workspace/panels/TodoPanel";
import type { PanelProps } from "../workspace/panels/types";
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
  todo: TodoPanel,
  numbers: NumbersPanel,
  notes: NotesPanel,
  links: LinksPanel,
  terminal: TerminalPanel,
};

const TYPE_FIRST = new Set(["todo", "numbers", "notes", "ask"]);

const FULL_PAGE: Record<string, string> = { inbox: "/inbox", systems: "/systems", investors: "/updates", runway: "/runway" };

// ---- Panel chrome ----

function PanelFrame({
  panel,
  onRemove,
  onDuplicate,
  onRename,
  setConfig,
  offerUndo,
}: PanelProps & {
  onRemove: () => void;
  /** Left out when there can't be another copy. */
  onDuplicate?: () => void;
  onRename: (title: string) => void;
}) {
  const navigate = useNavigate();
  const def = PANEL_BY_TYPE[panel.type];
  const Body = COMPONENTS[panel.type];
  const [editing, setEditing] = useState(false);
  const title = panel.title || def?.name || panel.type;
  const full = FULL_PAGE[panel.type];

  return (
    <div className="group/panel flex h-full flex-col overflow-hidden rounded-xl bg-base-2">
      <div className="panel-drag flex h-11 shrink-0 cursor-grab items-center gap-2 px-5 pt-1 active:cursor-grabbing">
        {editing ? (
          <input
            autoFocus
            defaultValue={title}
            maxLength={80}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={(e) => {
              setEditing(false);
              onRename(e.target.value.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setEditing(false);
            }}
            className="panel-no-drag min-w-0 flex-1 rounded border border-base bg-base px-1 text-[12px] text-fg outline-none"
          />
        ) : (
          <span
            onDoubleClick={() => setEditing(true)}
            title="Double-click to rename"
            className="min-w-0 flex-1 truncate text-[12px] text-subtle"
          >
            {title}
          </span>
        )}
        <div className="panel-no-drag flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/panel:opacity-100">
          {full && (
            <button onClick={() => navigate(full)} title="Open full page" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-fg">
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
          {onDuplicate && (
            <button onClick={onDuplicate} title="Duplicate panel" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-fg">
              <Copy className="h-3.5 w-3.5" />
            </button>
          )}
          <button onClick={onRemove} title="Remove panel" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-fg">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="panel-no-drag min-h-0 flex-1">
        {Body ? <Body panel={panel} setConfig={setConfig} offerUndo={offerUndo} /> : <div className="px-4 text-sm text-subtle">This panel isn't available in this version.</div>}
      </div>
    </div>
  );
}

// ---- Panel library (inline, above the board) ----

function PanelLibrary({
  board,
  business,
  onBusiness,
  onAdd,
  onReset,
  onClose,
}: {
  board: Board;
  business: BusinessType;
  onBusiness: (b: BusinessType) => void;
  onAdd: (def: PanelDef) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const full = isFull(board);
  const present = new Set(board.panels.map((p) => p.type));
  const suggestedTypes = new Set(BUSINESS_BY_ID[business].panels.map((p) => p.type));
  const ordered = [...PANELS.filter((p) => suggestedTypes.has(p.type)), ...PANELS.filter((p) => !suggestedTypes.has(p.type))];
  const isAdded = (d: PanelDef) => !d.multiple && present.has(d.type);

  return (
    <motion.section
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="overflow-hidden"
      aria-label="Add a panel"
    >
      <div className="mb-8 rounded-xl bg-base-2">
        <div className="flex flex-wrap items-center gap-3 border-b border-base px-4 py-3">
          <h2 className="text-[14px] font-semibold text-fg">Add a panel</h2>
          <label className="ml-2 flex items-center gap-2 text-[13px] text-subtle">
            Suggestions for
            <select
              value={business}
              onChange={(e) => onBusiness(e.target.value as BusinessType)}
              className="rounded-md border border-base bg-base px-2 py-1 text-[13px] text-fg outline-none focus:border-[rgb(var(--accent))]"
            >
              {BUSINESS_TYPES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-2">
            {full && <span className="text-[13px] text-muted">This board has {MAX_PANELS} panels, the most it can hold.</span>}
            <Button variant="ghost" onClick={onReset}>
              Start over with this layout
            </Button>
            <button onClick={onClose} title="Close" className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <ul className="grid grid-cols-1 divide-y divide-[rgb(var(--border))] md:grid-cols-2 md:divide-y-0 xl:grid-cols-3">
          {ordered.map((d) => {
            const Icon = d.icon;
            const added = isAdded(d);
            const suggested = suggestedTypes.has(d.type);
            return (
              <li key={d.type}>
                <button
                  onClick={() => onAdd(d)}
                  disabled={added || full}
                  className="group flex h-full w-full items-start gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-base-3 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
                      {d.name}
                      {suggested && !added && <span className="text-[11px] font-normal text-subtle">Suggested</span>}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-subtle">{d.description}</span>
                  </span>
                  <span className="mt-0.5 shrink-0 text-[12px] text-subtle group-enabled:group-hover:text-fg">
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
  const [doc, setDoc] = useState<Boards>(() => toBoards((me && saver.current(me)) ?? buildWorkspace(me?.business_type)));
  const [business, setBusiness] = useState<BusinessType>(me?.business_type ?? "other");
  const [sheet, setSheet] = useState<"panels" | "board" | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const { width, containerRef, mounted } = useContainerWidth();
  const removal = useSyncExternalStore(undo.subscribe, undo.latest);
  const board = activeBoard(doc);

  const docRef = useRef(doc);
  const meRef = useRef(me);
  meRef.current = me;

  const handlers = useMemo(
    () => ({
      onSaved: (workspace: ReturnType<typeof toWorkspace>) => {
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

  useEffect(() => {
    const to = params.get("board");
    if (to) openBoard(to);
    if (params.get("add") === "1") setSheet("panels");
    if (params.get("newboard") === "1") setSheet("board");
    if (params.size > 0) setParams({}, { replace: true });
  }, [params, setParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const layout = useMemo(
    () =>
      board.layout.map((l) => {
        const def = PANEL_BY_TYPE[board.panels.find((p) => p.id === l.i)?.type ?? ""];
        return { ...l, minW: def?.minW ?? 2, minH: def?.minH ?? 2 };
      }),
    [board],
  );

  /** Brings a new panel into view, ready to type in when that is what it's for. */
  const showPanel = (id: string, type: string) =>
    window.setTimeout(() => {
      const el = document.getElementById(`panel-${id}`);
      const field = TYPE_FIRST.has(type) ? el?.querySelector<HTMLElement>("input, textarea") : null;
      (field ?? el)?.focus({ preventScroll: true });
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 150);

  // ---- Panels ----

  function add(def: PanelDef) {
    const id = newPanelId(def.type);
    update((d) => changeBoard(d, d.active, (b) => addPanel(b, { id, type: def.type, title: null, config: {} }, def)));
    setSheet(null);
    showPanel(id, def.type);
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

  function onLayoutChange(boardId: string, next: Layout) {
    update((d) => changeBoard(d, boardId, (b) => applyLayout(b, next)));
  }

  // ---- Removing, with a way back ----

  const forget = (panels: WorkspacePanel[]) => panels.forEach((p) => void terminals.dispose(p.id));

  function remove(panel: WorkspacePanel) {
    const before = activeBoard(docRef.current);
    if (!before.panels.some((p) => p.id === panel.id)) return;
    undo.offer(
      {
        label: `${panel.title || PANEL_BY_TYPE[panel.type]?.name || "Panel"} removed`,
        panels: before.panels.filter((p) => p.id === panel.id),
        putBack: (d, panels) => changeBoard(setActive(d, before.id), before.id, (b) => putBackPanels(b, before, panels)),
      },
      forget,
    );
    update((d) => changeBoard(d, before.id, (b) => removePanel(b, panel.id)));
  }

  function startOver() {
    const before = activeBoard(docRef.current);
    const { panels, layout: fresh } = buildWorkspace(business);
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
    );
    update((d) => changeBoard(d, before.id, (b) => ({ ...b, panels, layout: fresh })));
    setSheet(null);
  }

  function removeWholeBoard(id: string) {
    const at = docRef.current.boards.findIndex((b) => b.id === id);
    const gone = docRef.current.boards[at];
    if (!gone || docRef.current.boards.length < 2) return;
    undo.offer({ label: `${gone.name} removed`, panels: gone.panels, putBack: (d, panels) => putBackBoard(d, { ...gone, panels }, at) }, forget);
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

  function undoLast() {
    const before = docRef.current.boards.flatMap((b) => b.panels);
    update((d) => undo.take(d) ?? d);
    const here = new Set(docRef.current.boards.flatMap((b) => b.panels.map((p) => p.id)));
    forget(before.filter((p) => !here.has(p.id)));
  }

  useKeys({ z: undoLast }, !chatOpen && !commandOpen);

  // ---- Boards ----

  function openBoard(id: string) {
    if (docRef.current.active === id) return;
    update((d) => setActive(d, id));
    containerRef.current?.closest("main")?.scrollTo({ top: 0 });
  }

  function createBoard(name: string, from: BusinessType | null) {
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

  const firstName = (me?.name || "").split(" ")[0];
  const several = doc.boards.length > 1;
  const toggle = (which: "panels" | "board") => setSheet((now) => (now === which ? null : which));

  return (
    <div className="px-8 pb-16 pt-6">
      <div className="mb-5 flex min-h-8 items-center justify-between gap-4">
        <h1 className="text-[20px] font-medium tracking-[-0.02em] text-fg">
          {greeting()}
          {firstName ? `, ${firstName}` : ""}
          <span className="ml-3 text-[13px] font-normal tracking-normal text-subtle">
            {new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
          </span>
        </h1>
        <div className="-mr-3 flex shrink-0 items-center">
          {!several && (
            <button
              onClick={() => toggle("board")}
              aria-expanded={sheet === "board"}
              title="New board"
              aria-label="New board"
              className="rounded-lg p-2 text-subtle transition-colors duration-150 hover:bg-base-3 hover:text-fg"
            >
              <PanelsTopLeft className="h-4 w-4" />
            </button>
          )}
          <Button variant="ghost" onClick={() => toggle("panels")} aria-expanded={sheet === "panels"}>
            <Plus className="h-4 w-4" /> Add panel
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
      {sheet === "board" && <NewBoard onCreate={createBoard} onClose={() => setSheet(null)} />}
      <AnimatePresence initial={false}>
        {sheet === "panels" && (
          <PanelLibrary
            board={board}
            business={business}
            onBusiness={(b) => void changeBusiness(b)}
            onAdd={add}
            onReset={startOver}
            onClose={() => setSheet(null)}
          />
        )}
      </AnimatePresence>
      {/* Offline changes are kept and saved later, and the top bar already says so. */}
      <ErrorNote error={isOffline(error) ? null : error} className="mb-3" />

      <div ref={containerRef} id="board" className="select-none" {...(several && { role: "tabpanel", "aria-labelledby": `tab-${board.id}` })}>
        {board.panels.length === 0 && (
          <button
            onClick={() => setSheet("panels")}
            className="flex h-60 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-base text-[13px] text-subtle transition-colors duration-150 hover:text-fg"
          >
            <LayoutGrid className="h-5 w-5" />
            This board is empty. Add the panels you check every day, like to-dos, your numbers or your inbox.
          </button>
        )}
        {mounted && board.panels.length > 0 && (
          <ReactGridLayout
            key={board.id}
            width={width}
            layout={layout}
            gridConfig={{ cols: GRID_COLS, rowHeight: 36, margin: [16, 16], containerPadding: [0, 0] }}
            dragConfig={{ enabled: true, handle: ".panel-drag", cancel: ".panel-no-drag", enableUserSelectHack: false }}
            resizeConfig={{ enabled: true, handles: ["se"], enableUserSelectHack: false }}
            compactor={verticalCompactor}
            onLayoutChange={(next) => onLayoutChange(board.id, next)}
          >
            {board.panels.map((p) => (
              <div key={p.id} id={`panel-${p.id}`} tabIndex={-1} className="scroll-mb-20 outline-none">
                <PanelFrame
                  panel={p}
                  onRemove={() => remove(p)}
                  onDuplicate={PANEL_BY_TYPE[p.type]?.multiple && !isFull(board) ? () => duplicate(p) : undefined}
                  onRename={(title) => patchPanel(p.id, (now) => ({ ...now, title: title || null }))}
                  setConfig={(patch) => setConfig(p.id, patch)}
                  offerUndo={(label, putBack) => offerUndo(p.id, label, putBack)}
                />
              </div>
            ))}
          </ReactGridLayout>
        )}
      </div>

      <AnimatePresence>
        {removal && (
          <motion.div
            key="undo"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            className="fixed bottom-6 left-8 z-10 flex max-w-[60vw] items-center gap-3 rounded-lg border border-base bg-base-3 py-1.5 pl-3 pr-1.5 text-[13px] text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]"
          >
            <span className="truncate">{removal.label}</span>
            <button onClick={undoLast} className="flex shrink-0 items-center gap-2 rounded-md px-2 py-1 text-muted hover:bg-base-4 hover:text-fg">
              Undo <Kbd>Z</Kbd>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
