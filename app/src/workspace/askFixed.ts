import { useSyncExternalStore } from "react";

/** The email whose "Is it fixed?" is open, and what comes after the answer. Outside React, so Home can lead to it. */
type Asking = { emailId: string; then: "reply" | "stay" };
let asking: Asking | null = null;
const listeners = new Set<() => void>();

export function askFixed(next: Asking | null) {
  asking = next;
  listeners.forEach((fn) => fn());
}

export const useAskFixed = (emailId: string): Asking | null => {
  const now = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => asking,
  );
  return now?.emailId === emailId ? now : null;
};
