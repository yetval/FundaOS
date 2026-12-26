import type { Workspace, WorkspaceLayoutItem, WorkspacePanel } from "../lib/api";
import { placed } from "./arrange.ts";
import { PANEL_BY_TYPE, newPanelId, type PanelDef } from "./catalog.ts";
import { mended } from "./mend.ts";
import { ARRANGED, lowest, tightest } from "./sizes.ts";

/*
 * Several boards, saved as one document. The first board sits at the top level of that document, where
 * versions of the app from before there were several boards look for the only one. The rest are in `boards`.
 * Everything here is pure: each change returns a new document, or the same one when nothing changed.
 */

/** The server refuses more than this. See api/app/routes/core.py. */
export const MAX_BOARDS = 12;
export const MAX_PANELS = 40;
export const MAX_CONFIG_CHARS = 20_000;

export interface Board {
  id: string;
  name: string;
  panels: WorkspacePanel[];
  layout: WorkspaceLayoutItem[];
}

export interface Boards {
  active: string;
  boards: Board[];
}

export type Config = Record<string, unknown>;

export const newBoardId = () => newPanelId("board");

export function toBoards(saved: Workspace): Boards {
  const ws = mended(saved);
  const first: Board = { id: ws.id || "home", name: ws.name || "Home", panels: ws.panels, layout: ws.layout };
  const boards = [first, ...(ws.boards ?? []).filter((b) => b.id !== first.id)];
  return { active: boards.some((b) => b.id === ws.active) ? ws.active! : first.id, boards };
}

export function toWorkspace({ active, boards }: Boards): Workspace {
  const [first, ...rest] = boards;
  return { version: ARRANGED, ...first, active, boards: rest };
}

export const activeBoard = (doc: Boards): Board => doc.boards.find((b) => b.id === doc.active) ?? doc.boards[0];

export function setActive(doc: Boards, id: string): Boards {
  return doc.active === id || !doc.boards.some((b) => b.id === id) ? doc : { ...doc, active: id };
}

export function changeBoard(doc: Boards, id: string, fn: (board: Board) => Board): Boards {
  const board = doc.boards.find((b) => b.id === id);
  const next = board && fn(board);
  return !next || next === board ? doc : { ...doc, boards: doc.boards.map((b) => (b === board ? next : b)) };
}

// ---- Boards ----

/** Adds a board at the end and opens it. */
export function addBoard(doc: Boards, name: string, from: Pick<Board, "panels" | "layout">): Boards {
  if (doc.boards.length >= MAX_BOARDS) return doc;
  const id = newBoardId();
  const board = { id, name: name.trim() || `Board ${doc.boards.length + 1}`, panels: from.panels, layout: from.layout };
  return { active: id, boards: [...doc.boards, board] };
}

export function moveBoard(doc: Boards, id: string, by: number): Boards {
  const from = doc.boards.findIndex((b) => b.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= doc.boards.length) return doc;
  const boards = [...doc.boards];
  boards.splice(to, 0, ...boards.splice(from, 1));
  return { ...doc, boards };
}

export function removeBoard(doc: Boards, id: string): Boards {
  const at = doc.boards.findIndex((b) => b.id === id);
  if (at < 0 || doc.boards.length < 2) return doc;
  const boards = doc.boards.filter((b) => b.id !== id);
  return { active: doc.active === id ? boards[Math.min(at, boards.length - 1)].id : doc.active, boards };
}

export function putBackBoard(doc: Boards, board: Board, at: number): Boards {
  if (doc.boards.some((b) => b.id === board.id) || doc.boards.length >= MAX_BOARDS) return doc;
  return { active: board.id, boards: [...doc.boards.slice(0, at), board, ...doc.boards.slice(at)] };
}

// ---- Panels ----

export const isFull = (board: Board) => board.panels.length >= MAX_PANELS;

export function addPanel(board: Board, panel: WorkspacePanel, def: PanelDef): Board {
  if (isFull(board)) return board;
  return { ...board, panels: [...board.panels, panel], layout: [...board.layout, placed(board.layout, { i: panel.id, w: def.w, h: def.h }, tightest(def.type), (_, w) => lowest(def.type, w))] };
}

/** Puts a wide panel above everything else. */
export function addOnTop(board: Board, panel: WorkspacePanel, h: number): Board {
  return {
    ...board,
    panels: [panel, ...board.panels],
    layout: [{ i: panel.id, x: 0, y: 0, w: 12, h }, ...board.layout.map((l) => ({ ...l, y: l.y + h }))],
  };
}

/** A copy never starts a program by itself, and never carries over the text of a customer's bug report. */
function copyConfig({ type, config }: WorkspacePanel): Config {
  const copy = structuredClone(config);
  if (type !== "terminal") return copy;
  return config.once ? { cwd: config.cwd } : { ...copy, autostart: false };
}

/** Puts a copy right below the original. */
export function duplicatePanel(board: Board, panelId: string, copyId: string): Board {
  const at = board.panels.findIndex((p) => p.id === panelId);
  const panel = board.panels[at];
  if (!panel || isFull(board) || !PANEL_BY_TYPE[panel.type]?.multiple) return board;
  const copy = { ...panel, id: copyId, config: copyConfig(panel) };
  const spot = board.layout.find((l) => l.i === panelId);
  const below = spot ? spot.y + spot.h : 0;
  const shifted = board.layout.map((l) => (spot && l.y >= below ? { ...l, y: l.y + spot.h } : l));
  return {
    ...board,
    panels: [...board.panels.slice(0, at + 1), copy, ...board.panels.slice(at + 1)],
    layout: spot ? [...shifted, { ...spot, i: copyId, y: below }] : shifted,
  };
}

export function removePanel(board: Board, panelId: string): Board {
  if (!board.panels.some((p) => p.id === panelId)) return board;
  return { ...board, panels: board.panels.filter((p) => p.id !== panelId), layout: board.layout.filter((l) => l.i !== panelId) };
}

/** Puts panels back where they were in `before`. Anything added to the board since then moves below them. */
export function putBackPanels(board: Board, before: Board, removed: WorkspacePanel[]): Board {
  const here = new Map([...board.panels, ...removed].map((p) => [p.id, p]));
  const old = before.panels.flatMap((p) => here.get(p.id) ?? []);
  const oldIds = new Set(old.map((p) => p.id));
  const added = board.panels.filter((p) => !oldIds.has(p.id));
  if (old.length + added.length > MAX_PANELS) return board;
  const layout = before.layout.filter((l) => oldIds.has(l.i));
  const bottom = layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
  return {
    ...board,
    panels: [...old, ...added],
    layout: [...layout, ...board.layout.filter((l) => !oldIds.has(l.i)).map((l) => ({ ...l, y: l.y + bottom }))],
  };
}

/** Puts one panel back where it was, and leaves the cards that were moved since where they are now. */
export function insertPanel(board: Board, before: Board, panel: WorkspacePanel): Board {
  const spot = before.layout.find((l) => l.i === panel.id);
  if (!spot || isFull(board) || board.panels.some((p) => p.id === panel.id)) return board;
  // Everything from there on makes way together, so nothing overlaps. The grid lifts what has room again.
  const layout = board.layout.map((l) => (l.y + l.h > spot.y ? { ...l, y: l.y + spot.y + spot.h } : l));
  const at = before.panels.findIndex((p) => p.id === panel.id);
  return { ...board, panels: [...board.panels.slice(0, at), panel, ...board.panels.slice(at)], layout: [...layout, spot] };
}

/** Takes new positions from the grid. It can be a moment behind, so only panels on both sides count. */
export function applyLayout(board: Board, next: readonly WorkspaceLayoutItem[]): Board {
  const now = new Map(board.layout.map((l) => [l.i, l]));
  const from = new Map(next.map((l) => [l.i, l]));
  let changed = false;
  const layout = board.panels.flatMap(({ id }) => {
    const old = now.get(id);
    const item = from.get(id);
    if (!item || (old && old.x === item.x && old.y === item.y && old.w === item.w && old.h === item.h)) return old ?? [];
    changed = true;
    return { i: id, x: item.x, y: item.y, w: item.w, h: item.h };
  });
  return changed ? { ...board, layout } : board;
}

/** Changes a panel on whichever board it is, because a panel can save its last words after its board is closed. */
export function changePanel(doc: Boards, panelId: string, fn: (panel: WorkspacePanel) => WorkspacePanel): Boards {
  const board = doc.boards.find((b) => b.panels.some((p) => p.id === panelId));
  if (!board) return doc;
  return changeBoard(doc, board.id, (b) => ({ ...b, panels: b.panels.map((p) => (p.id === panelId ? fn(p) : p)) }));
}

// ---- Lists inside a panel ----

/** Undoes a removal from a list without losing what was changed or added since. */
export function putBackItems<T extends { id: string }>(before: T[], now: T[]): T[] {
  const current = new Map(now.map((x) => [x.id, x]));
  const old = new Set(before.map((x) => x.id));
  return [...before.map((x) => current.get(x.id) ?? x), ...now.filter((x) => !old.has(x.id))];
}

/** Whether the server will accept this panel, with a little room to spare. */
export const fits = (config: Config) => JSON.stringify(config).length <= MAX_CONFIG_CHARS - 200;
