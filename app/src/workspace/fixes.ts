import { useCallback, useSyncExternalStore } from "react";
import * as terminals from "./terminals";

/*
 * The fixes that are open beside their emails. Like the terminals themselves they live outside React, so one keeps
 * running while the founder reads another email or leaves the inbox, and is there again when they come back.
 */

export interface OpenFix {
  subject: string | null;
  config: Record<string, unknown>;
}

const open = new Map<string, OpenFix>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** The terminal of an email's fix. */
export const fixTerminal = (emailId: string) => `fix-${emailId}`;

export const isRunning = (emailId: string) => ["starting", "running"].includes(terminals.status(fixTerminal(emailId)).status);

export function openFix(emailId: string, fix: OpenFix) {
  open.set(emailId, fix);
  tell();
}

export function changeFix(emailId: string, patch: Record<string, unknown>) {
  const fix = open.get(emailId);
  if (!fix) return;
  open.set(emailId, { ...fix, config: { ...fix.config, ...patch } });
  tell();
}

/** Stops the fix and puts its pane away. What it changed in the repo stays. */
export async function closeFix(emailId: string) {
  open.delete(emailId);
  tell();
  await terminals.dispose(fixTerminal(emailId));
}

/** The fix open beside this email, or null. */
export const useFix = (emailId: string | null): OpenFix | null => useSyncExternalStore(subscribe, () => (emailId ? (open.get(emailId) ?? null) : null));

/** Whether a fix for this email is at work, for the list. */
export function useFixRunning(emailId: string): boolean {
  const has = useFix(emailId) !== null;
  return useSyncExternalStore(
    useCallback((fn) => (has ? terminals.subscribe(fixTerminal(emailId), fn) : () => undefined), [emailId, has]),
    () => has && isRunning(emailId),
  );
}
