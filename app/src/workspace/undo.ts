import type { WorkspacePanel } from "../lib/api";
import type { Boards } from "./boards.ts";
import * as steps from "./steps.ts";

/*
 * What was just removed, and how to put it back. It lives outside React, so it is still there
 * after a quick look at the inbox. Each removal has its own few seconds, and the newest goes back first.
 */

export const UNDO_MS = 6000;
/** For a whole card, board or investor, which hold more than one line. */
export const LONG_UNDO_MS = 15_000;

interface Removal {
  id: number;
  /** When it was offered, to tell it from other changes since. */
  at: number;
  label: string;
  /** Panels that are off the board. They can still save, and their programs keep running, until time is up. */
  panels: WorkspacePanel[];
  putBack: (doc: Boards, panels: WorkspacePanel[]) => Boards;
  onGone?: (panels: WorkspacePanel[]) => void;
  /** Held without a toast, for cards that an undo took off the board. Redo brings them back as they were. */
  quiet?: boolean;
}

let removals: readonly Removal[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: readonly Removal[]) {
  removals = next;
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const latest = (): Removal | null => removals.filter((r) => !r.quiet).at(-1) ?? null;

export function offer(removal: Omit<Removal, "id" | "at" | "onGone">, onGone?: (panels: WorkspacePanel[]) => void, ms = UNDO_MS): number {
  const id = nextId++;
  set([...removals, { ...removal, id, at: performance.now(), onGone }]);
  setTimeout(() => {
    const gone = removals.find((r) => r.id === id);
    if (!gone) return;
    set(removals.filter((r) => r !== gone));
    onGone?.(gone.panels);
  }, ms);
  return id;
}

/** Withdraws an offer, for when the same thing is undone another way. Returns its panels as they are by now, or none when its time has passed. */
export function withdraw(id: number | undefined): WorkspacePanel[] {
  const removal = removals.find((r) => r.id === id);
  if (!removal) return [];
  set(removals.filter((r) => r !== removal));
  return removal.panels;
}

/** Lets go of everything at once, for when other boards open and there is nothing to put it back on. */
export function endAll() {
  steps.clear();
  const gone = removals;
  set([]);
  gone.forEach((r) => r.onGone?.(r.panels));
}

/** Takes one removal back, the newest unless `id` names another. Null when its time has passed. */
export function take(doc: Boards, id = latest()?.id): Boards | null {
  const removal = removals.find((r) => r.id === id);
  if (!removal) return null;
  set(removals.filter((r) => r !== removal));
  return removal.putBack(doc, removal.panels);
}

/** Changes a removed panel. Returns false when no removal holds it. */
export function changeRemoved(panelId: string, fn: (panel: WorkspacePanel) => WorkspacePanel): boolean {
  if (!removals.some((r) => r.panels.some((p) => p.id === panelId))) return false;
  removals = removals.map((r) => ({ ...r, panels: r.panels.map((p) => (p.id === panelId ? fn(p) : p)) }));
  return true;
}
