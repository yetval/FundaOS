import { useEffect, useRef, useSyncExternalStore } from "react";

/*
 * Whether the FundaOS server can be reached. This is the one place that decides, and it asks the server itself: one
 * answer that got lost says nothing about the others. The top bar says it once, for the whole app.
 *
 * It asks at most once every few seconds, so the app can never flood its own server, however many requests fail.
 */

export const EVERY_MS = 3000;

export function createReach(ask: () => Promise<boolean>, every = EVERY_MS) {
  let reachable = true;
  let asked = -Infinity;
  let asking: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  function set(now: boolean) {
    if (now === reachable) return;
    reachable = now;
    listeners.forEach((fn) => fn());
  }

  /** Asks the server, or waits for the question that is already on its way. */
  function look(): Promise<boolean> {
    return (asking ??= new Promise<void>((go) => setTimeout(go, Math.max(0, asked + every - Date.now())))
      .then(() => {
        asked = Date.now();
        return ask().catch(() => false);
      })
      .then((there) => {
        asking = null;
        set(there);
        if (!there) void look(); // until it's back
        return there;
      }));
  }

  return {
    get: () => reachable,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** A request got no answer. Says whether the server is there after all. */
    lost: (): Promise<boolean> => (reachable ? look() : Promise.resolve(false)),
  };
}

let ask = async () => true;
/** How to ask the server whether it's there. api.ts sets it, and tests don't. */
export const askWith = (fn: () => Promise<boolean>) => void (ask = fn);

const reach = createReach(() => ask());
export const lost = reach.lost;

export const useReachable = (): boolean => useSyncExternalStore(reach.subscribe, reach.get);

/** Runs each time the server can be reached again. For outside a component. */
export const onBack = (fn: () => void) => void reach.subscribe(() => reach.get() && fn());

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
