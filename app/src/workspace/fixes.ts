import { useCallback, useSyncExternalStore } from "react";
import { api, type FixChanges, type FixClaim } from "../lib/api";
import * as cache from "../lib/cache";
import { claimOf, forgetClaim, Held, holder, leave, lostTo, take } from "../lib/claims";
import { notify } from "../lib/notices";
import { changedSince, fixEmails, type FixSeen } from "../lib/promises";
import { loadPromises, peekPromises, sendFixNews, stillFixed } from "../lib/promiseStore";
import { clock } from "../lib/utils";
import { agentPulse, type Pulse } from "./agentPulse";
import { isDesktop } from "./catalog";
import { changedBy, endFix, fixFor, sayFixed, theFix } from "./fixRecord";
import * as terminals from "./terminals";

/*
 * The fixes that are open beside their emails. Like the terminals themselves they live outside React, so one keeps
 * running while the founder reads another email or leaves the inbox, and is there again when they come back.
 */

export interface OpenFix {
  subject: string | null;
  /** Who reported it. */
  name: string;
  /** The repo it is in. Two at once in one would mix what they change. */
  root: string;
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

/** Its shell stays open after the agent, so that alone doesn't say it is running. */
const pulses = new Map<string, Pulse>();
const terminalOpen = (emailId: string) => ["starting", "running"].includes(terminals.status(fixTerminal(emailId)).status);
export const isRunning = (emailId: string) => terminalOpen(emailId) && !pulses.get(emailId)?.ended;

/** The fix that is still open in a repo, other than this email's own. */
export function openIn(root: string, emailId: string): { emailId: string; name: string } | null {
  for (const [id, fix] of open) if (id !== emailId && fix.root === root && isRunning(id)) return { emailId: id, name: fix.name };
  return null;
}

export function openFix(emailId: string, fix: Omit<OpenFix, "run">) {
  open.set(emailId, { ...fix, run: ++runs });
  pulses.delete(emailId);
  tell();
  // The customer stays on Home from here on, until they know how it ended.
  said.delete(emailId);
  lost.delete(emailId);
  report(emailId, "started");
  following.get(emailId)?.();
  following.set(emailId, terminals.subscribe(fixTerminal(emailId), () => void followed(emailId)));
  watchFixes();
}

function followed(emailId: string) {
  // It never got as far as a terminal, so nothing is being fixed.
  if (terminals.status(fixTerminal(emailId)).status === "error") report(emailId, "stopped");
  tell();
  void look(emailId);
}

/** The same agent again, with the same report, in the same folder. */
export async function startAgain(emailId: string) {
  const fix = open.get(emailId);
  if (!fix) return;
  await terminals.reset(fixTerminal(emailId));
  sayFixed(emailId, undefined); // it wasn't after all, so once this one is done they are asked again
  openFix(emailId, { ...fix, config: { ...fix.config, autostart: true } });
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
  pulses.delete(emailId);
  await terminals.dispose(fixTerminal(emailId));
  const now = await compare(emailId);
  see(emailId, now.seen);
  if (now.seen === "changed") reportChanged(emailId, now.changes!);
  // Closed with nothing done, so nothing is being fixed.
  else if (now.seen === "same") {
    endFix(emailId);
    see(emailId, null);
    report(emailId, "stopped");
    forgetClaim(emailId);
  }
  // Without git nobody can tell what it did, but it isn't at work any more.
  else if (!lost.has(emailId)) void leave(emailId).catch(() => undefined);
}

/** The fix open beside this email, or null. */
export const useFix = (emailId: string | null): OpenFix | null => useSyncExternalStore(subscribe, () => (emailId ? (open.get(emailId) ?? null) : null));

/** Whether a fix for this email is at work, for the list. */
export function useFixRunning(emailId: string): boolean {
  const has = useFix(emailId) !== null;
  return useSyncExternalStore(
    useCallback(
      (fn) => {
        const stop = [subscribe(fn), ...(has ? [terminals.subscribe(fixTerminal(emailId), fn)] : [])];
        return () => stop.forEach((end) => end());
      },
      [emailId, has],
    ),
    () => has && isRunning(emailId),
  );
}

/*
 * What this computer can see of each fix: whether the agent is at work, and whether files changed since it began. The
 * server is only told what is certain, so another window or computer can show it too, and only while the fix is this
 * computer's own.
 */

const LOOK_MS = 15_000;
const PULSE_MS = 2_000;
const BEAT_MS = 60_000;

let seen: ReadonlyMap<string, FixSeen> = new Map();
/** What the server was told, so each thing is told once. */
const said = new Map<string, string>();
const following = new Map<string, () => void>();
/** The ones another computer took over. What happens here is no longer news. */
const lost = new Set<string>();

function see(emailId: string, now: FixSeen | null) {
  if ((seen.get(emailId) ?? null) === now) return;
  const next = new Map(seen);
  if (now) next.set(emailId, now);
  else next.delete(emailId);
  seen = next;
  tell();
}

export const changedWords = (seen: FixSeen) => (seen === "changed" ? "Files changed." : seen === "same" ? "Nothing changed." : "");

export const useFixesSeen = (): ReadonlyMap<string, FixSeen> => useSyncExternalStore(subscribe, () => seen);

function lose(emailId: string, { who, started_at, mine }: FixClaim) {
  if (lost.has(emailId)) return;
  lost.add(emailId);
  forgetClaim(emailId);
  see(emailId, null);
  // The founder started it again from a newer email in the conversation. That one tells the news from now on.
  if (mine) return;
  void loadPromises(true).catch(() => undefined); // so it says who is on it now
  const cwd = fixFor(emailId)?.cwd ?? open.get(emailId)?.config.cwd;
  notify({ key: `fix:${emailId}`, text: `${who} took this fix over at ${clock(started_at)}.${cwd ? ` Your changes are still in ${String(cwd)}.` : ""}`, tone: "bad", action: { label: "View", to: `/inbox?id=${encodeURIComponent(emailId)}` } });
}

/** Asks for something only the holder may do. A claim that is gone, but that nobody else has, is taken again. */
async function asHolder(emailId: string, ask: () => Promise<unknown>): Promise<void> {
  if (lost.has(emailId)) return;
  try {
    await ask();
  } catch (e) {
    const taken = lostTo(e);
    if (!taken) throw e;
    if (taken.claim) return lose(emailId, taken.claim);
    try {
      await take(emailId);
    } catch (e) {
      if (e instanceof Held) return lose(emailId, e.claim);
      throw e;
    }
    await ask();
  }
}

/** One after another, so "started" never lands after "stopped". What didn't get through is told again at the next look. */
let telling: Promise<unknown> = Promise.resolve();
function report(emailId: string, news: "started" | "ready" | "undone" | "stopped", commits: string[] = [], files = 0) {
  const what = JSON.stringify([news, commits, files]);
  if (lost.has(emailId) || said.get(emailId) === what) return;
  said.set(emailId, what);
  telling = telling.then(() => asHolder(emailId, () => sendFixNews(holder(), emailId, news, commits, files))).catch(() => said.get(emailId) === what && said.delete(emailId));
}

/** Files changed. Commits by their titles, files by their number: the change itself stays on this computer. */
function reportChanged(emailId: string, { commits, files }: FixChanges) {
  report(emailId, "ready", commits, files.length);
  if (!fixFor(emailId)?.said) return;
  // They said it is fixed before the server knew of it, as after the sample company starts over.
  telling = telling
    .then(async () => {
      const p = peekPromises()?.find((p) => p.email_ids.includes(emailId) && p.ready_at && !p.fixed_at && !p.shipped_at);
      if (p && (await theFix(emailId))) await stillFixed(p);
    })
    .catch(() => undefined);
}

async function compare(emailId: string): Promise<{ seen: "changed" | "same" | "unknown" | null; changes?: FixChanges }> {
  const start = isDesktop() ? fixFor(emailId) : null;
  if (!start || start.over) return { seen: null };
  const now = await changedBy(emailId).catch(() => null); // the folder is gone, or isn't a repo any more
  const changed = now && changedSince(now.start, now.changes);
  return now && changed !== null ? { seen: changed ? "changed" : "same", changes: now.changes } : { seen: "unknown" };
}

async function look(emailId: string): Promise<void> {
  if (lost.has(emailId)) return see(emailId, null);
  const running = () => open.has(emailId) && isRunning(emailId);
  // While the agent works, what changed so far says nothing.
  if (running()) {
    see(emailId, "running");
    if (!said.has(emailId)) report(emailId, "started"); // it couldn't be told that this one started
    return;
  }
  const p = peekPromises()?.find((p) => fixEmails(p).includes(emailId));
  if (p?.shipped_at || (!p && !open.has(emailId))) return;
  const now = await compare(emailId);
  if (running()) return;
  see(emailId, now.seen);
  if (now.seen === "changed") reportChanged(emailId, now.changes!);
  else if (now.seen === "same" && p?.ready_at && !p.commits.length) report(emailId, "undone");
}

function lookAtAll() {
  if (document.hidden) return;
  const known = (peekPromises() ?? []).filter((p) => !p.shipped_at && !p.told_at).flatMap((p) => fixEmails(p).filter((id) => fixFor(id)));
  for (const id of new Set([...open.keys(), ...known])) void look(id);
}

/** Whether each agent is still there. */
async function feelPulses() {
  for (const id of open.keys()) {
    if (terminals.status(fixTerminal(id)).status !== "running") continue;
    const busy = await terminals.busy(fixTerminal(id)).catch(() => true); // it can't be told, so nothing is claimed
    if (!open.has(id)) continue;
    const before = pulses.get(id);
    const now = agentPulse(before, busy, Date.now());
    pulses.set(id, now);
    if (Boolean(before?.ended) === now.ended) continue;
    tell();
    void look(id);
  }
}

function beat() {
  for (const id of open.keys()) {
    const claim = claimOf(id);
    if (claim && terminalOpen(id)) void asHolder(id, () => api.keepFix(claimOf(id) ?? claim, holder())).catch(() => undefined);
  }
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
  window.setInterval(() => void feelPulses(), PULSE_MS);
  window.setInterval(beat, BEAT_MS);
  lookAtAll();
}
