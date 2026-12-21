import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, GripVertical, LayoutGrid, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, ErrorNote } from "../components/ui";
import { api, type BusinessType, type Workspace, type WorkspaceLayoutItem, type WorkspacePanel } from "../lib/api";
import { useApp } from "../lib/app";
import { greeting } from "../lib/utils";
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
    <div className="group/panel flex h-full flex-col overflow-hidden rounded-2xl border border-base bg-base-2">
      <div className="panel-drag flex cursor-grab items-center gap-2 px-3 pb-2 pt-2.5 active:cursor-grabbing">
        <GripVertical className="h-3.5 w-3.5 shrink-0 text-subtle opacity-0 transition-opacity group-hover/panel:opacity-100" />
        <Icon className="h-3.5 w-3.5 shrink-0 text-accent" />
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
            className="panel-no-drag min-w-0 flex-1 rounded border border-accent bg-base px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-base outline-none"
          />
        ) : (
          <span
            onDoubleClick={() => setEditing(true)}
            title="Double-click to rename"
            className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-subtle"
          >
            {title}
          </span>
        )}
        <div className="panel-no-drag flex items-center gap-0.5 opacity-0 transition-opacity group-hover/panel:opacity-100">
          {full && (
            <button onClick={() => navigate(full)} title="Open full page" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-base">
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
          {confirming ? (
            <span className="flex items-center gap-1 text-[11px]">
              <button onClick={onRemove} className="rounded bg-bad px-1.5 py-0.5 font-medium text-white">
                Remove
              </button>
              <button onClick={() => setConfirming(false)} className="rounded px-1 py-0.5 text-subtle hover:text-base">
                Keep
              </button>
            </span>
          ) : (
            <button onClick={() => setConfirming(true)} title="Remove panel" className="rounded p-1 text-subtle hover:bg-base-3 hover:text-base">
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

// ---- Add panel sheet ----

function PanelCard({ def, onAdd, disabled }: { def: PanelDef; onAdd: () => void; disabled: boolean }) {
  const Icon = def.icon;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-base bg-base px-3 py-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-base">{def.name}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-muted">{def.description}</div>
      </div>
      <button
        onClick={onAdd}
        disabled={disabled}
        className="shrink-0 rounded-lg border border-base px-2.5 py-1 text-xs text-muted hover:border-accent/60 hover:text-base disabled:cursor-default disabled:opacity-50"
      >
        {disabled ? (
          <span className="flex items-center gap-1">
            <Check className="h-3 w-3" /> Added
          </span>
        ) : (
          "Add"
        )}
      </button>
    </div>
  );
}

function AddPanelSheet({
  open,
  onClose,
  workspace,
  business,
  onBusiness,
  onAdd,
  onReset,
}: {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  business: BusinessType;
  onBusiness: (b: BusinessType) => void;
  onAdd: (def: PanelDef) => void;
  onReset: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const present = new Set(workspace.panels.map((p) => p.type));
  const suggestedTypes = [...new Set(BUSINESS_BY_ID[business].panels.map((p) => p.type))];
  const suggested = suggestedTypes.map((t) => PANEL_BY_TYPE[t]).filter(Boolean);
  const others = PANELS.filter((p) => !suggestedTypes.includes(p.type));
  const isAdded = (d: PanelDef) => !d.multiple && present.has(d.type);

  useEffect(() => {
    if (!open) setConfirmReset(false);
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0 z-30 bg-black/30"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: 420 }}
            animate={{ x: 0 }}
            exit={{ x: 420 }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="fixed bottom-0 right-0 top-0 z-40 flex w-[400px] flex-col border-l border-base bg-base-2"
          >
            <div className="flex items-center justify-between border-b border-base px-5 py-4">
              <div className="font-semibold text-base">Add a panel</div>
              <button onClick={onClose} className="rounded p-1 text-subtle hover:text-base">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <label className="block">
                <span className="text-xs font-medium text-muted">Your business</span>
                <select
                  value={business}
                  onChange={(e) => onBusiness(e.target.value as BusinessType)}
                  className="mt-1 w-full rounded-lg border border-base bg-base px-3 py-2 text-sm text-base outline-none focus:border-accent"
                >
                  {BUSINESS_TYPES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <section>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-subtle">
                  Suggested for {BUSINESS_BY_ID[business].name}
                </div>
                <div className="space-y-2">
                  {suggested.map((d) => (
                    <PanelCard key={d.type} def={d} disabled={isAdded(d)} onAdd={() => onAdd(d)} />
                  ))}
                </div>
              </section>
              <section>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-subtle">More panels</div>
                <div className="space-y-2">
                  {others.map((d) => (
                    <PanelCard key={d.type} def={d} disabled={isAdded(d)} onAdd={() => onAdd(d)} />
                  ))}
                </div>
              </section>
            </div>
            <div className="border-t border-base px-5 py-4">
              {confirmReset ? (
                <div className="flex items-center gap-2 text-sm">
                  <span className="flex-1 text-muted">Replace your board? Notes and links on it will be lost.</span>
                  <Button
                    variant="danger"
                    className="px-2.5 py-1 text-xs"
                    onClick={() => {
                      onReset();
                      setConfirmReset(false);
                    }}
                  >
                    Replace
                  </Button>
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setConfirmReset(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <button onClick={() => setConfirmReset(true)} className="text-sm text-muted hover:text-base">
                  Reset board to the {BUSINESS_BY_ID[business].name} layout
                </button>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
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

  return (
    <div className="px-6 pb-16 pt-8">
      <div className="mb-4 flex items-end justify-between gap-4 px-1">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-base">
            {greeting()}
            {firstName ? `, ${firstName}` : ""}.
          </h1>
          <p className="mt-1 text-sm text-muted">
            {me?.company_name ? `${me.company_name} · ` : ""}Drag panels by their title, resize from the corner.
          </p>
        </div>
        <Button variant="primary" onClick={() => setSheetOpen(true)}>
          <Plus className="h-4 w-4" /> Add panel
        </Button>
      </div>
      <ErrorNote error={saveError} className="mb-3" />

      <div ref={containerRef} className="select-none">
        {workspace.panels.length === 0 && (
          <button
            onClick={() => setSheetOpen(true)}
            className="flex h-60 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-base text-sm text-subtle hover:border-accent/50 hover:text-base"
          >
            <LayoutGrid className="h-5 w-5" />
            Your board is empty. Add a panel.
          </button>
        )}
        {mounted && workspace.panels.length > 0 && (
          <ReactGridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: GRID_COLS, rowHeight: 36, margin: [12, 12], containerPadding: [0, 0] }}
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

      <AddPanelSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        workspace={workspace}
        business={business}
        onBusiness={(b) => void changeBusiness(b)}
        onAdd={addPanel}
        onReset={resetBoard}
      />
    </div>
  );
}
