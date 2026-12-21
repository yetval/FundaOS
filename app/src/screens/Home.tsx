import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, GripVertical, LayoutGrid, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, ErrorNote } from "../components/ui";
import { api, type BusinessType, type Workspace, type WorkspaceLayoutItem, type WorkspacePanel } from "../lib/api";
import { useApp } from "../lib/app";
import { cn, greeting } from "../lib/utils";
import {
  BUSINESS_BY_ID,
  BUSINESS_TYPES,
  GRID_COLS,
  PANEL_BY_TYPE,
  PANELS,
  buildWorkspace,
  newPanelId,
  placeNew,
  type PanelDef,
} from "../workspace/catalog";
import {
  AskPanel,
  BriefPanel,
  GithubPanel,
  InboxPanel,
  InvestorsPanel,
  MetricsPanel,
  RunwayPanel,
  SystemsPanel,
} from "../workspace/panels/DataPanels";
import { LinksPanel } from "../workspace/panels/LinksPanel";
import { NotesPanel } from "../workspace/panels/NotesPanel";
import { TerminalPanel } from "../workspace/panels/TerminalPanel";
import type { PanelProps } from "../workspace/panels/types";
import * as terminals from "../workspace/terminals";

const COMPONENTS: Record<string, ComponentType<PanelProps>> = {
  brief: BriefPanel,
  metrics: MetricsPanel,
  runway: RunwayPanel,
  inbox: InboxPanel,
  systems: SystemsPanel,
  github: GithubPanel,
  investors: InvestorsPanel,
  ask: AskPanel,
  notes: NotesPanel,
  links: LinksPanel,
  terminal: TerminalPanel,
};

const FULL_PAGE: Record<string, string> = { inbox: "/inbox", systems: "/systems", investors: "/updates" };

function sameLayout(a: WorkspaceLayoutItem[], b: WorkspaceLayoutItem[]) {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((l) => [l.i, l]));
  return a.every((l) => {
    const o = byId.get(l.i);
    return o && o.x === l.x && o.y === l.y && o.w === l.w && o.h === l.h;
  });
}

// ---- Panel chrome ----

function PanelFrame({
  panel,
  onRemove,
  onRename,
  setConfig,
}: {
  panel: WorkspacePanel;
  onRemove: () => void;
  onRename: (title: string) => void;
  setConfig: (patch: Record<string, unknown>) => void;
}) {
  const navigate = useNavigate();
  const def = PANEL_BY_TYPE[panel.type];
  const Body = COMPONENTS[panel.type];
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const title = panel.title || def?.name || panel.type;
  const Icon = def?.icon ?? LayoutGrid;
  const full = FULL_PAGE[panel.type];

  return (
    <div className="group/panel flex h-full flex-col overflow-hidden rounded-xl border border-base bg-base-2">
      <div className="panel-drag flex h-10 shrink-0 cursor-grab items-center gap-2 px-3 active:cursor-grabbing">
        <Icon className="h-4 w-4 shrink-0 text-subtle group-hover/panel:hidden" />
        <GripVertical className="hidden h-4 w-4 shrink-0 text-subtle group-hover/panel:block" />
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
            className="panel-no-drag min-w-0 flex-1 rounded border border-accent bg-base px-1 text-[13px] font-semibold text-fg outline-none"
          />
        ) : (
          <span
            onDoubleClick={() => setEditing(true)}
            title="Double-click to rename"
            className="min-w-0 flex-1 truncate text-[13px] font-semibold text-fg"
          >
            {title}
          </span>
        )}
        <div className="panel-no-drag flex items-center gap-0.5 opacity-0 transition-opacity group-hover/panel:opacity-100">
          {full && (
            <button onClick={() => navigate(full)} title="Open full page" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-fg">
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
          {confirming ? (
            <span className="flex items-center gap-1 text-[11px]">
              <button onClick={onRemove} className="rounded bg-bad px-1.5 py-0.5 font-medium text-white">
                Remove
              </button>
              <button onClick={() => setConfirming(false)} className="rounded px-1 py-0.5 text-subtle hover:text-fg">
                Keep
              </button>
            </span>
          ) : (
            <button onClick={() => setConfirming(true)} title="Remove panel" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-fg">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="panel-no-drag min-h-0 flex-1">
        {Body ? <Body panel={panel} setConfig={setConfig} /> : <div className="px-4 text-sm text-subtle">This panel isn't available in this version.</div>}
      </div>
    </div>
  );
}

// ---- Panel library (inline, above the board) ----

function PanelLibrary({
  workspace,
  business,
  onBusiness,
  onAdd,
  onReset,
  onClose,
}: {
  workspace: Workspace;
  business: BusinessType;
  onBusiness: (b: BusinessType) => void;
  onAdd: (def: PanelDef) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const present = new Set(workspace.panels.map((p) => p.type));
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
      <div className="mb-4 rounded-xl border border-base bg-base-2">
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
            {confirmReset ? (
              <>
                <span className="text-[13px] text-muted">Replace this board? Notes and links on it are lost.</span>
                <Button variant="danger" onClick={() => { onReset(); setConfirmReset(false); }}>
                  Replace board
                </Button>
                <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmReset(true)}>
                Start over with this layout
              </Button>
            )}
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
                  disabled={added}
                  className="group flex h-full w-full items-start gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-base-3 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", suggested ? "text-accent" : "text-subtle")} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
                      {d.name}
                      {suggested && !added && <span className="text-[11px] font-normal text-accent">Suggested</span>}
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
  const { me, setMe } = useApp();
  const [params, setParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<Workspace>(() => me?.workspace ?? buildWorkspace(me?.business_type));
  const [business, setBusiness] = useState<BusinessType>(me?.business_type ?? "other");
  const [sheetOpen, setSheetOpen] = useState(params.get("add") === "1");
  const [saveError, setSaveError] = useState<Error | null>(null);
  const { width, containerRef, mounted } = useContainerWidth();

  // Persist changes shortly after they happen; flush on leave.
  const pending = useRef<Workspace | null>(me?.workspace ? null : workspace);
  const timer = useRef<number | undefined>(undefined);
  const meRef = useRef(me);
  meRef.current = me;

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const ws = pending.current;
    if (!ws) return;
    pending.current = null;
    try {
      const saved = await api.saveWorkspace(ws);
      if (meRef.current) setMe({ ...meRef.current, workspace: saved.workspace });
      setSaveError(null);
    } catch (e) {
      setSaveError(e as Error);
    }
  }, [setMe]);

  const update = useCallback(
    (fn: (ws: Workspace) => Workspace) => {
      setWorkspace((prev) => {
        const next = fn(prev);
        pending.current = next;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void flush(), 600);
        return next;
      });
    },
    [flush],
  );

  useEffect(() => {
    if (pending.current) timer.current = window.setTimeout(() => void flush(), 50);
    return () => void flush();
  }, [flush]);

  useEffect(() => {
    if (params.get("add") === "1") {
      setSheetOpen(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const layout = useMemo(
    () =>
      workspace.layout.map((l) => {
        const def = PANEL_BY_TYPE[workspace.panels.find((p) => p.id === l.i)?.type ?? ""];
        return { ...l, minW: def?.minW ?? 2, minH: def?.minH ?? 2 };
      }),
    [workspace],
  );

  function onLayoutChange(next: Layout) {
    const clean = next.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
    if (sameLayout(clean, workspace.layout)) return;
    update((ws) => ({ ...ws, layout: clean }));
  }

  function addPanel(def: PanelDef) {
    const id = newPanelId(def.type);
    update((ws) => ({
      ...ws,
      panels: [...ws.panels, { id, type: def.type, title: null, config: {} }],
      layout: [...ws.layout, placeNew(ws.layout, id, def)],
    }));
    setSheetOpen(false);
    window.setTimeout(() => document.getElementById(`panel-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
  }

  function removePanel(id: string) {
    void terminals.dispose(id);
    update((ws) => ({ ...ws, panels: ws.panels.filter((p) => p.id !== id), layout: ws.layout.filter((l) => l.i !== id) }));
  }

  function patchPanel(id: string, patch: Partial<WorkspacePanel>) {
    update((ws) => ({ ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  }

  function setConfig(id: string, patch: Record<string, unknown>) {
    update((ws) => ({ ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, config: { ...p.config, ...patch } } : p)) }));
  }

  async function changeBusiness(b: BusinessType) {
    setBusiness(b);
    try {
      const updated = await api.updateMe({ business_type: b });
      if (meRef.current) setMe({ ...meRef.current, business_type: updated.business_type });
    } catch (e) {
      setSaveError(e as Error);
    }
  }

  function resetBoard() {
    workspace.panels.forEach((p) => void terminals.dispose(p.id));
    update(() => buildWorkspace(business));
    setSheetOpen(false);
  }

  const firstName = (me?.name || "").split(" ")[0];

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="px-5 pb-16 pt-6">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
            {greeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <span className="text-[13px] text-subtle">{today}</span>
        </div>
        <Button variant={sheetOpen ? "secondary" : "primary"} onClick={() => setSheetOpen((o) => !o)} aria-expanded={sheetOpen}>
          <Plus className="h-4 w-4" /> Add panel
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {sheetOpen && (
          <PanelLibrary
            workspace={workspace}
            business={business}
            onBusiness={(b) => void changeBusiness(b)}
            onAdd={addPanel}
            onReset={resetBoard}
            onClose={() => setSheetOpen(false)}
          />
        )}
      </AnimatePresence>
      <ErrorNote error={saveError} className="mb-3" />

      <div ref={containerRef} className="select-none">
        {workspace.panels.length === 0 && (
          <button
            onClick={() => setSheetOpen(true)}
            className="flex h-60 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-base text-[13px] text-subtle transition-colors duration-150 hover:text-fg"
          >
            <LayoutGrid className="h-5 w-5" />
            Your board is empty. Add the panels you check every day, like revenue, inbox or a terminal.
          </button>
        )}
        {mounted && workspace.panels.length > 0 && (
          <ReactGridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: GRID_COLS, rowHeight: 36, margin: [10, 10], containerPadding: [0, 0] }}
            dragConfig={{ enabled: true, handle: ".panel-drag", cancel: ".panel-no-drag", enableUserSelectHack: false }}
            resizeConfig={{ enabled: true, handles: ["se"], enableUserSelectHack: false }}
            compactor={verticalCompactor}
            onLayoutChange={onLayoutChange}
          >
            {workspace.panels.map((p) => (
              <div key={p.id} id={`panel-${p.id}`}>
                <PanelFrame
                  panel={p}
                  onRemove={() => removePanel(p.id)}
                  onRename={(title) => patchPanel(p.id, { title: title || null })}
                  setConfig={(patch) => setConfig(p.id, patch)}
                />
              </div>
            ))}
          </ReactGridLayout>
        )}
      </div>

    </div>
  );
}
