import { useEffect, useRef, useSyncExternalStore } from "react";

/* Whether the last request got through to the FundaOS server. The top bar says so once, for the whole app. */

let reachable = true;
const listeners = new Set<() => void>();

export function setReachable(now: boolean) {
  if (now === reachable) return;
  reachable = now;
  listeners.forEach((fn) => fn());
}

/** The same outside a component. */
export const onBack = (fn: () => void) => void listeners.add(() => reachable && fn());

export function useReachable(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => reachable,
  );
}

/** Runs when the server can be reached again after being away. */
export function useReconnect(fn: () => void) {
  const now = useReachable();
  const before = useRef(now);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (now && !before.current) ref.current();
    before.current = now;
  }, [now]);
}
