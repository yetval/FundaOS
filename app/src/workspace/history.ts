import type { WorkspacePanel } from "../lib/api";
import { placed } from "./arrange.ts";
import { MAX_PANELS, type Board } from "./boards.ts";

/*
 * Undo and redo for how a board is arranged: which cards are on it, where, how big, their colors and names.
 * What is written inside a card is not part of it, so undoing a move never takes back a note.
 */

export interface Step {
  boardId: string;
  /** The board as it was. */
  before: Board;
  /** Cards this step put on the board. Undoing it takes them off again. */
  added: readonly string[];
  /** When it happened, to tell it from other things Z can undo. */
  at: number;
  /** The toast that offers to undo the same thing. */
  offer?: number;
}

export interface History {
  past: readonly Step[];
  future: readonly Step[];
}

export const EMPTY: History = { past: [], future: [] };
const MOST = 100;

export const record = (h: History, step: Step): History => ({ past: [...h.past.slice(1 - MOST), step], future: [] });

/** Forgets a step that was undone from its toast. */
export const forget = (h: History, offer: number): History => ({ past: h.past.filter((s) => s.offer !== offer), future: [] });

/** The board as it was before a step, with what was written in the cards since. `late` has cards that saved after they were removed. */
export function restored(board: Board, step: Step, late: readonly WorkspacePanel[] = []): Board {
  const here = new Map(board.panels.map((p) => [p.id, p]));
  const after = new Map(late.map((p) => [p.id, p]));
  const old = new Set(step.before.panels.map((p) => p.id));
  // Cards that came from somewhere else meanwhile, such as "Fix with AI", stay.
  const others = board.panels.filter((p) => !old.has(p.id) && !step.added.includes(p.id));
  if (old.size + others.length > MAX_PANELS) return board;
  const panels = step.before.panels.map((p) => {
    const now = here.get(p.id);
    if (!now) {
      const last = after.get(p.id);
      // What ran in it has stopped by now. Undo never starts a program.
      return last ?? (p.type === "terminal" ? { ...p, config: { ...p.config, autostart: false } } : p);
    }
    const { tint: _tint, bare: _bare, ...written } = now.config;
    const { tint, bare } = p.config;
    return { ...now, title: p.title, config: { ...written, ...(tint !== undefined && { tint }), ...(bare !== undefined && { bare }) } };
  });
  let layout = [...step.before.layout];
  for (const p of others) {
    const { w, h } = board.layout.find((l) => l.i === p.id) ?? { w: 4, h: 6 };
    layout = [...layout, placed(layout, { i: p.id, w, h }, w)];
  }
  return { ...board, panels: [...panels, ...others], layout };
}

/** The step that takes back going from `now` to `next`. */
export function opposite(now: Board, next: Board, at: number): Step {
  const had = new Set(now.panels.map((p) => p.id));
  return { boardId: now.id, before: now, added: next.panels.filter((p) => !had.has(p.id)).map((p) => p.id), at };
}
