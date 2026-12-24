import { useSyncExternalStore } from "react";

/*
 * What the founder has to know wherever they are: a reply that went out, or one that didn't.
 * Kept outside the screens, because a screen is often gone by the time its answer comes.
 */

export interface Notice {
  /** A newer notice with the same key takes the place of the older one. */
  key: string;
  text: string;
  /** Bad news stays until it is dismissed. Good news leaves by itself. */
  tone: "good" | "bad";
  action?: { label: string; to: string };
}

const GOOD_MS = 6000;
let notices: Notice[] = [];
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
  set([...notices.filter((n) => n.key !== notice.key), notice].slice(-4));
  if (notice.tone === "good") timers.set(notice.key, setTimeout(() => dismiss(notice.key), GOOD_MS));
}

export const current = () => notices;

export function useNotices(): Notice[] {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, current);
}
