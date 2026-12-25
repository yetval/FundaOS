import { useCallback, useSyncExternalStore } from "react";
import type { FixChanges } from "../lib/api";
import * as cache from "../lib/cache";
import { changedSince, fingerprint, fixEmails, type FixSeen } from "../lib/promises";
import { peekPromises, sendFixNews } from "../lib/promiseStore";
import { isDesktop } from "./catalog";
import { fixChanges, fixFor } from "./fixRecord";
import * as terminals from "./terminals";

/*
 * The fixes that are open beside their emails. Like the terminals themselves they live outside React, so one keeps
 * running while the founder reads another email or leaves the inbox, and is there again when they come back.
 */

export interface OpenFix {
  subject: string | null;
  config: Record<string, unknown>;
  /** Counts up with each start, so the pane starts anew when the same email is fixed again. */
  run: number;
}

const open = new Map<string, OpenFix>();
let runs = 0;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** The terminal of an email's fix. */
export const fixTerminal = (emailId: string) => `fix-${emailId}`;

export const isRunning = (emailId: string) => ["starting", "running"].includes(terminals.status(fixTerminal(emailId)).status);

export function openFix(emailId: string, fix: Omit<OpenFix, "run">) {
  open.set(emailId, { ...fix, run: ++runs });
  tell();
  // The customer stays on Home from here on, until they know how it ended.
  said.delete(emailId);
  report(emailId, "started");
  following.get(emailId)?.();
  following.set(emailId, terminals.subscribe(fixTerminal(emailId), () => void look(emailId)));
  watchFixes();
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
  following.get(emailId)?.();
  following.delete(emailId);
  await terminals.dispose(fixTerminal(emailId));
  const now = await compare(emailId);
  see(emailId, now.seen);
  if (now.seen === "changed") reportReady(emailId, now.changes!);
  // Closed with nothing done, so nothing is being fixed.
  else if (now.seen === "same") report(emailId, "stopped");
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

/*
 * What this computer can see of each fix: whether the agent is at work, and whether the repo changed since it began.
 * The server is only told what is certain, so another window or computer can show it too.
 */

const LOOK_MS = 15_000;
/** A change counts once it was the same twice, so "Fix ready" doesn't come up between two edits. */
const SETTLE_MS = 5_000;

let seen: ReadonlyMap<string, FixSeen> = new Map();
const last = new Map<string, string>();
/** What the server was told, so each thing is told once. */
const said = new Map<string, string>();
const following = new Map<string, () => void>();

function see(emailId: string, now: FixSeen | null) {
  if ((seen.get(emailId) ?? null) === now) return;
  const next = new Map(seen);
  if (now) next.set(emailId, now);
  else next.delete(emailId);
  seen = next;
  tell();
}

export const useFixesSeen = (): ReadonlyMap<string, FixSeen> => useSyncExternalStore(subscribe, () => seen);

/** One after another, so "started" never lands after "stopped". What didn't get through is told again at the next look. */
let telling: Promise<unknown> = Promise.resolve();
function report(emailId: string, news: "started" | "ready" | "undone" | "stopped", commits: string[] = [], files = 0) {
  const what = JSON.stringify([news, commits, files]);
  if (said.get(emailId) === what) return;
  said.set(emailId, what);
  telling = telling.then(() => sendFixNews(emailId, news, commits, files)).catch(() => said.get(emailId) === what && said.delete(emailId));
}

/** The fix changed something. Commits by their titles, files by their number: the change itself stays on this computer. */
export const reportReady = (emailId: string, { commits, files }: FixChanges) => report(emailId, "ready", commits, files.length);

async function compare(emailId: string): Promise<{ seen: "changed" | "same" | "unknown" | null; changes?: FixChanges }> {
  const start = isDesktop() ? fixFor(emailId) : null;
  if (!start) return { seen: null };
  const changes = await fixChanges(start).catch(() => null); // the folder is gone, or isn't a repo any more
  const changed = changes && changedSince(start, changes);
  return changes && changed !== null ? { seen: changed ? "changed" : "same", changes } : { seen: "unknown" };
}

async function look(emailId: string): Promise<void> {
  const running = open.has(emailId) && isRunning(emailId);
  if (running) see(emailId, "running");
  const p = peekPromises()?.find((p) => fixEmails(p).includes(emailId));
  if (!p) {
    // It couldn't be told that this one started.
    if (running && !said.has(emailId)) report(emailId, "started");
    return;
  }
  if (p.shipped_at) return;
  const now = await compare(emailId);
  const alive = open.has(emailId) && isRunning(emailId);
  see(emailId, alive ? "running" : now.seen);
  if (now.seen === "changed") {
    const print = fingerprint(now.changes!);
    const settled = last.get(emailId) === print;
    last.set(emailId, print);
    if (settled || !alive) reportReady(emailId, now.changes!);
    else setTimeout(() => void look(emailId), SETTLE_MS);
  } else if (now.seen === "same" && p.ready_at && !p.commits.length) report(emailId, "undone");
}

function lookAtAll() {
  if (document.hidden) return;
  const known = (peekPromises() ?? []).filter((p) => !p.shipped_at && !p.told_at).flatMap((p) => fixEmails(p).filter((id) => fixFor(id)));
  for (const id of new Set([...open.keys(), ...known])) void look(id);
}

let watching = false;
/** Starts looking, once for the whole app. */
export function watchFixes() {
  if (watching || !isDesktop()) return;
  watching = true;
  let known = "";
  cache.subscribe("promises", () => {
    const now = (peekPromises() ?? []).map((p) => p.id).join();
    if (now !== known) lookAtAll();
    known = now;
  });
  window.setInterval(lookAtAll, LOOK_MS);
  lookAtAll();
}
