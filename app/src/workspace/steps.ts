import { EMPTY, type History } from "./history.ts";

/* What can be undone and redone on the boards. Outside React, so a look at the inbox doesn't end it. */

let steps: History = EMPTY;
const listeners = new Set<() => void>();

export const now = () => steps;

export function set(next: History) {
  steps = next;
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** For when other boards open: each role has its own, with the same ids. */
export const clear = () => set(EMPTY);
