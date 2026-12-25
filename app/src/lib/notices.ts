import { useSyncExternalStore } from "react";

/*
 * What the founder has to know wherever they are: a reply that went out, or one that didn't.
 * Kept outside the screens, because a screen is often gone by the time its answer comes.
 */

export interface Notice {
  /** A newer notice with the same key takes the place of the older one. */
  key: string;
  text: string;
  /** Bad news stays until it is dismissed. Good news leaves by itself. "wait" stays until what it is about is over. */
  tone: "good" | "bad" | "wait";
  /** `run` instead of `to` does something here. */
  action?: { label: string; to?: string; run?: () => void };
  /** Tries again what this says didn't work. */
  retry?: () => void;
  /** Offers Undo, also on Z. `to` is where that leads. */
  undo?: { run: () => void; to?: string };
}

const GOOD_MS = 6000;
const MOST = 4;
let notices: Notice[] = [];
/** When each Undo was offered, and when the screen last offered one of its own. Z takes the newest. */
const offered = new Map<string, number>();
let screenOffer = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function set(next: Notice[]) {
  notices = next;
  listeners.forEach((fn) => fn());
}

export function dismiss(key: string) {
  clearTimeout(timers.get(key));
  timers.delete(key);
  if (notices.some((n) => n.key === key)) set(notices.filter((n) => n.key !== key));
}

export function notify(notice: Notice) {
  clearTimeout(timers.get(notice.key));
  timers.delete(notice.key);
  if (notice.undo) offered.set(notice.key, performance.now());
  else offered.delete(notice.key);
  const all = [...notices.filter((n) => n.key !== notice.key), notice];
  // Bad news only makes room for other bad news. Good news is the first to go. What is still under way stays.
  while (all.length > MOST) {
    const at = all.findIndex((n) => n.tone === "good");
    const out = at < 0 ? all.findIndex((n) => n.tone === "bad") : at;
    if (out < 0) break;
    all.splice(out, 1);
  }
  set(all);
  if (notice.tone === "good") timers.set(notice.key, setTimeout(() => dismiss(notice.key), GOOD_MS));
}

export const current = () => notices;

/** A screen that shows an undo of its own says so, or takes it back with null. */
export function screenOffers(at: number | null) {
  screenOffer = at ?? 0;
  listeners.forEach((fn) => fn());
}

/** The notice that Z undoes, or null while the screen has something newer to undo. */
export function undoNext(): Notice | null {
  const last = notices.filter((n) => n.undo).sort((a, b) => offered.get(a.key)! - offered.get(b.key)!).at(-1);
  return last && offered.get(last.key)! >= screenOffer ? last : null;
}

export const useUndoNext = () => useSyncExternalStore(listen, undoNext);

function listen(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const useNotices = (): Notice[] => useSyncExternalStore(listen, current);
